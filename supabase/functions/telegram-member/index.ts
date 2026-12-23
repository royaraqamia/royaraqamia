/**
 * The member Telegram bot's webhook (ADR 0301).
 *
 * It verifies Telegram's secret, keeps only private text messages, stores the
 * update by `update_id` so a Telegram retry is a no-op, and rings the doorbell
 * that wakes the turn worker. It never calls a model, never starts a turn and
 * never sends a message: everything else happens in the app behind the same
 * service-role boundary the turn worker already uses.
 *
 * Deploy:
 *   supabase functions deploy telegram-member --no-verify-jwt
 * Secrets (Dashboard > Edge Functions > Secrets, or `supabase secrets set`):
 *   TELEGRAM_MEMBER_WEBHOOK_SECRET  the value passed to setWebhook's secret_token
 *   TELEGRAM_MEMBER_BOT_TOKEN       the same bot token the app uses, only to
 *                                   dismiss the button spinner (answerCallbackQuery)
 *   SUPABASE_SECRET_KEYS            the platform's JSON object with a
 *                                   `telegram_member` secret key carrying
 *                                   service_role rights on the telegram tables
 */

function telegramSecretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    return keys['telegram_member'] ?? '';
  } catch {
    return '';
  }
}

const reply = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain' } });

interface TelegramMemberUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    caption?: string;
    voice?: { file_id?: string; duration?: number; mime_type?: string };
    photo?: { file_id?: string }[];
    chat?: { id?: number; type?: string };
    from?: { id?: number; username?: string; is_bot?: boolean };
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: { id?: number };
    message?: {
      message_id?: number;
      chat?: { id?: number; type?: string };
    };
  };
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return reply('ok');

  const expected = Deno.env.get('TELEGRAM_MEMBER_WEBHOOK_SECRET') ?? '';
  const presented = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!expected || presented !== expected) return reply('forbidden', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = telegramSecretKey();
  if (!supabaseUrl || !serviceKey) return reply('misconfigured', 500);

  // Secret keys are not JWTs: they travel on `apikey` only (owner webhook).
  const headers = {
    apikey: serviceKey,
    'content-type': 'application/json',
  };

  let update: TelegramMemberUpdate;
  try {
    update = await request.json();
  } catch {
    return reply('ok');
  }

  const wake = async () => {
    await fetch(`${supabaseUrl}/rest/v1/rpc/wake_telegram_door`, {
      method: 'POST',
      headers,
      body: '{}',
    }).catch(() => undefined);
  };

  // A confirm/reject button tap: store by callback id (a redelivered tap is a
  // no-op), dismiss the spinner immediately, and wake the worker to resolve it.
  const callback = update.callback_query;
  if (callback) {
    const callbackId = typeof callback.id === 'string' ? callback.id : '';
    const chatId = callback.message?.chat?.id;
    const fromId = callback.from?.id;
    const data = (callback.data ?? '').trim();
    if (
      !callbackId ||
      typeof chatId !== 'number' ||
      typeof fromId !== 'number' ||
      !/^a:[cr]:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data)
    ) {
      return reply('ok');
    }

    const stored = await fetch(
      `${supabaseUrl}/rest/v1/telegram_member_callbacks?on_conflict=callback_id`,
      {
        method: 'POST',
        headers: { ...headers, prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify({
          callback_id: callbackId,
          chat_id: chatId,
          telegram_user_id: fromId,
          message_id: callback.message?.message_id ?? null,
          data,
        }),
      }
    );
    if (!stored.ok) return reply(await stored.text(), 500);

    const botToken = Deno.env.get('TELEGRAM_MEMBER_BOT_TOKEN') ?? '';
    if (botToken) {
      await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackId }),
      }).catch(() => undefined);
    }

    const rows = await stored.json().catch(() => []);
    if (Array.isArray(rows) && rows.length > 0) await wake();
    return reply('ok');
  }

  const message = update.message;
  if (!message) return reply('ok');

  const updateId = update.update_id;
  const chatId = message.chat?.id;
  const userId = message.from?.id;
  const text = (message.text ?? message.caption ?? '').trim();
  const voice = message.voice;
  const photos = Array.isArray(message.photo) ? message.photo : [];
  const photo = photos.length > 0 ? photos[photos.length - 1] : undefined;
  const mediaKind = voice?.file_id ? 'voice' : photo?.file_id ? 'photo' : null;
  const fileId = voice?.file_id ?? photo?.file_id ?? null;
  if (
    typeof updateId !== 'number' ||
    typeof chatId !== 'number' ||
    typeof userId !== 'number' ||
    message.chat?.type !== 'private' ||
    message.from?.is_bot ||
    (!text && !fileId)
  ) {
    return reply('ok');
  }

  const stored = await fetch(`${supabaseUrl}/rest/v1/telegram_updates?on_conflict=update_id`, {
    method: 'POST',
    headers: { ...headers, prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({
      update_id: updateId,
      chat_id: chatId,
      telegram_user_id: userId,
      username: message.from?.username ?? null,
      message_id: message.message_id ?? null,
      body: text.slice(0, 4096),
      media_kind: mediaKind,
      file_id: fileId,
      media_mime: voice?.mime_type ?? (mediaKind === 'photo' ? 'image/jpeg' : null),
      media_duration:
        typeof voice?.duration === 'number' && Number.isFinite(voice.duration)
          ? Math.round(voice.duration)
          : null,
    }),
  });

  if (!stored.ok) {
    // The update is not stored yet: a 500 makes Telegram retry delivery.
    return reply(await stored.text(), 500);
  }

  const rows = await stored.json().catch(() => []);
  if (!Array.isArray(rows) || rows.length === 0) return reply('ok'); // already stored

  // Stored, so a failed doorbell is only a latency problem; the one-minute
  // pg_cron backstop wakes the same route.
  await wake();

  return reply('ok');
});
