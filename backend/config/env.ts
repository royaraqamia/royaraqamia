import { appVersion } from '@/backend/config/generated/app-version';
import { resolveOrigin } from '@/backend/config/origin';

const DEFAULT_PUSH_ENDPOINT_ALLOWLIST =
  '.google.com, fcm.googleapis.com, updates.push.services.mozilla.com, .notify.windows.com, web.push.apple.com';

function read(name: string): string | undefined {
  return process.env[name];
}

/**
 * A deployment number, never a guess hidden in a service: an empty value uses
 * the safe default, and an unusable one falls back too rather than starting a
 * worker that claims nothing or infinitely many turns (#2007).
 */
function readPositiveInt(name: string, fallback: number, min: number, max: number): number {
  const raw = read(name)?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback;
}

export const env = {
  get supabaseUrl(): string | undefined {
    return read('NEXT_PUBLIC_SUPABASE_URL');
  },
  get supabasePublishableKey(): string | undefined {
    return read('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  },
  get supabaseServiceRoleKey(): string | undefined {
    return read('SUPABASE_SERVICE_ROLE_KEY');
  },
  /**
   * The scheduled allowlist sync's own credential. It is deliberately not the
   * Supabase key: that key must never travel to our own HTTP endpoint, and the
   * sync must survive a database-key rotation (`docs/security.md`).
   */
  get adminSyncSecret(): string | undefined {
    return read('ADMIN_SYNC_SECRET');
  },
  get turnstileSecret(): string | undefined {
    return read('TURNSTILE_SECRET_KEY');
  },
  get pendingLoginSecret(): string | undefined {
    return read('PENDING_LOGIN_SECRET');
  },
  get passwordBreachCheckEnabled(): boolean {
    const raw = read('PASSWORD_BREACH_CHECK_ENABLED');
    if (raw === undefined || raw.trim() === '') return true;
    return !['0', 'false', 'off', 'no'].includes(raw.trim().toLowerCase());
  },
  get resendApiKey(): string | undefined {
    return read('RESEND_API_KEY');
  },
  /**
   * The assistant's web search (ADR-0206). No key is no tool: a deployment
   * without one answers the way it always did, and never offers a search it
   * cannot run.
   */
  get tavilyApiKey(): string | undefined {
    return read('TAVILY_API_KEY');
  },
  /**
   * The chat location card's map and place name (ADR-0267). No key is no map:
   * the point is still stored and the card names its coordinates, so a
   * deployment without one never offers an image it cannot draw.
   */
  get geoapifyApiKey(): string | undefined {
    return read('GEOAPIFY_API_KEY')?.trim() || undefined;
  },
  get resendFromName(): string | undefined {
    return read('RESEND_FROM_NAME');
  },
  get resendFromEmail(): string | undefined {
    return read('RESEND_FROM_EMAIL');
  },
  get upstashRedisUrl(): string | undefined {
    return read('UPSTASH_REDIS_REST_URL');
  },
  get upstashRedisToken(): string | undefined {
    return read('UPSTASH_REDIS_REST_TOKEN');
  },
  get dataDir(): string | undefined {
    return read('DATA_DIR');
  },
  get habitflowSupabaseUrl(): string | undefined {
    return read('SUPABASE_URL') ?? read('NEXT_PUBLIC_SUPABASE_URL');
  },
  /**
   * The site's public origin — the only source of an absolute URL (ADR-0178).
   * Precedence and the production requirement live in `resolveOrigin`.
   */
  get origin(): string {
    return resolveOrigin();
  },
  get version(): string {
    return (
      read('VERCEL_DEPLOYMENT_ID') ||
      read('VERCEL_GIT_COMMIT_SHA') ||
      // Render sets this for a service built from a repo, at build and at
      // runtime; without it `/api/version` answered `unknown` on every deploy
      // (issue #1466).
      read('RENDER_GIT_COMMIT') ||
      read('NEXT_BUILD_ID') ||
      'unknown'
    );
  },
  get releaseVersion(): string {
    return appVersion.releaseVersion;
  },
  get mcpTokenEncryptionKey(): string | undefined {
    return read('MCP_TOKEN_ENCRYPTION_KEY');
  },
  /**
   * The coding agent's GitHub App (ADR-0219). The client reads these at call time;
   * these getters are the documented, typed door for the same four values. The
   * PEM may arrive with literal `\n` escapes from a secret manager, so real
   * newlines are restored here as well.
   */
  get githubAppId(): string | undefined {
    return read('GITHUB_APP_ID')?.trim() || undefined;
  },
  get githubAppPrivateKey(): string | undefined {
    const raw = read('GITHUB_APP_PRIVATE_KEY')?.trim();
    if (!raw) return undefined;
    return raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
  },
  get githubAppClientId(): string | undefined {
    return read('GITHUB_APP_CLIENT_ID')?.trim() || undefined;
  },
  get githubAppClientSecret(): string | undefined {
    return read('GITHUB_APP_CLIENT_SECRET')?.trim() || undefined;
  },
  get adminEmails(): string[] {
    return (read('ADMIN_EMAILS') ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0);
  },
  get vapidPublicKey(): string | undefined {
    return read('NEXT_PUBLIC_VAPID_PUBLIC_KEY');
  },
  get vapidPrivateKey(): string | undefined {
    return read('VAPID_PRIVATE_KEY');
  },
  get vapidSubject(): string | undefined {
    return read('VAPID_SUBJECT');
  },
  get pushWebhookToken(): string | undefined {
    return read('PUSH_WEBHOOK_TOKEN');
  },
  get fcmProjectId(): string | undefined {
    return read('FCM_PROJECT_ID');
  },
  get fcmClientEmail(): string | undefined {
    return read('FCM_CLIENT_EMAIL');
  },
  /**
   * The Firebase service account's PEM private key. Environment variables cannot
   * carry real newlines, so the value arrives with the literal `\n` escapes the
   * downloaded JSON uses; normalising here keeps every use site from having to
   * remember that.
   */
  get fcmPrivateKey(): string | undefined {
    const raw = read('FCM_PRIVATE_KEY');
    if (raw === undefined || raw.trim() === '') return undefined;
    return raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw;
  },
  get cronSecret(): string | undefined {
    return read('CRON_SECRET');
  },
  /**
   * How many turns the runner executes at once (#2007). A turn mostly waits on
   * the provider, so this is bounded by provider rate limits, the search and
   * transcription vendors, and the memory of one in-flight context — never by
   * CPU alone. Sixteen is the VPS starting point; raising it needs a measurement.
   */
  get turnPoolSize(): number {
    return readPositiveInt('TURN_POOL_SIZE', 16, 1, 64);
  },

  /** The most queued and running turns the deployment accepts before a 429. */
  get turnQueueMax(): number {
    return readPositiveInt('TURN_QUEUE_MAX', 0, 0, 10_000);
  },

  /** The project ceiling's warning threshold, as a percentage. */
  get turnAlertPct(): number {
    return readPositiveInt('TURN_ALERT_PCT', 80, 1, 100);
  },

  /** How often the runner writes its one queue-depth and timing line. */
  get turnMetricsIntervalMs(): number {
    return readPositiveInt('TURN_METRICS_MS', 60_000, 5_000, 3_600_000);
  },
  /**
   * The salt behind a visitor's ledger subject (ADR-0075). It never leaves the
   * server, and rotating it forgets every visitor's 24-hour window — which is
   * the intended effect, not a bug. A deployment that has not set it yet falls
   * back to the MCP encryption key, which is already required to be secret, and
   * finally to a fixed local value so development and tests stay runnable.
   */
  get anonymousIpSalt(): string {
    return (
      read('ANONYMOUS_IP_SALT') ??
      read('MCP_TOKEN_ENCRYPTION_KEY') ??
      'royaraqamia-anonymous-local'
    ).trim();
  },
  /**
   * The HMAC key behind the keyboard's rewrite-only credential (ADR-0220). The
   * token is stateless, so this is the only server-side secret it needs; it is
   * never sent to the app or the IME. It can fall back to the MCP encryption key,
   * which is already required to be secret, but never to a fixed value: with no
   * secret at all, minting and verification refuse rather than accepting a token
   * anyone could sign.
   */
  get keyboardRewriteSecret(): string | undefined {
    return (
      read('KEYBOARD_REWRITE_SECRET')?.trim() ||
      read('MCP_TOKEN_ENCRYPTION_KEY')?.trim() ||
      undefined
    );
  },
  /**
   * The assistant's provider (ADR-0113, #817). Any OpenAI-compatible endpoint
   * works, so switching vendor is these three values and nothing else: OpenCode's
   * gateway and `deepseek-v4.1-flash` are the defaults — the endpoint and key the
   * agent pipeline already answers with — and another base URL is the escape
   * hatch. `OPENCODE_API_KEY` is the same credential, so a deployment that has it
   * for the workflows does not carry a second copy. A missing key means the
   * assistant is off — the thread stays readable and says so — not broken.
   */
  get aiChatBaseUrl(): string | undefined {
    return read('AI_CHAT_BASE_URL');
  },
  get aiChatModel(): string | undefined {
    return read('AI_CHAT_MODEL');
  },
  /**
   * The model that judges a finished draft before it is revealed (ADR-0213).
   * Empty uses the calibrated default; `off` disables the gate entirely, so a
   * deployment can turn the turn back into its pre-gate form without a deploy.
   */
  get aiChatJudgeModel(): string | undefined {
    return read('AI_CHAT_JUDGE_MODEL');
  },
  get aiChatApiKey(): string | undefined {
    // `??` would stop at an empty value, which is exactly what a cleared
    // variable and the test suite both produce.
    return read('AI_CHAT_API_KEY')?.trim() || read('OPENCODE_API_KEY')?.trim() || undefined;
  },
  /**
   * The assistant's embeddings (ADR-0185 decision 1): a model of its own, on the
   * same OpenAI-compatible endpoint and key as the turns, never the chat model.
   *
   * Empty is a supported state, not a misconfiguration — recall falls back to
   * lexical and a turn still answers. `AI_EMBEDDING_DIMENSIONS` must equal the
   * index generation (`EMBEDDING_GENERATION.dimensions`); a different width is a
   * new table and a backfill, and until that exists the client reports the
   * mismatch and stays off rather than writing vectors that cannot be compared.
   */
  get aiEmbeddingModel(): string | undefined {
    return read('AI_EMBEDDING_MODEL')?.trim() || undefined;
  },
  /**
   * Where the embeddings live, when that is not where the turns live.
   *
   * The chat gateway this deployment turns on serves chat models only — it has
   * no `/embeddings` route — so the embedding model is a second provider on the
   * same kind of OpenAI-compatible API (ADR-0190). Empty means the turn keeps
   * the chat endpoint and key, which is what an endpoint that does serve
   * embeddings wants.
   */
  get aiEmbeddingBaseUrl(): string | undefined {
    return read('AI_EMBEDDING_BASE_URL')?.trim() || undefined;
  },
  get aiEmbeddingApiKey(): string | undefined {
    return read('AI_EMBEDDING_API_KEY')?.trim() || undefined;
  },
  /**
   * Whether a settled turn is read for facts worth saving (ADR-0182 decision 2,
   * #1511). Off unless a deployment says otherwise.
   *
   * Extraction is a provider call on every turn that no member asked for and
   * nothing else pays, and it writes rows on the member's behalf — so it is
   * switched on by a decision that can point at a measurement, not by a merge.
   */
  get memoryExtractionEnabled(): boolean {
    const raw = read('MEMORY_EXTRACTION')?.trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
  },
  /**
   * The operator's stop for every scheduled run in the deployment (ADR-0184
   * decision 7, #1444). A truthy value makes the daily sweep answer without
   * claiming: no lease is taken, no task is run, and nothing is spent.
   */
  get agentTasksDisabled(): boolean {
    const raw = read('AGENT_TASKS_DISABLED')?.trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
  },
  get aiEmbeddingDimensions(): number | undefined {
    const raw = read('AI_EMBEDDING_DIMENSIONS')?.trim();
    if (!raw) return undefined;

    const dimensions = Number(raw);
    return Number.isInteger(dimensions) && dimensions > 0 ? dimensions : undefined;
  },
  /**
   * The assistant's speech-to-text providers (ADR-0302, ADR-0303). Gemini's
   * free-tier `gemini-transcribe-1` runs first when its key is present;
   * Cloudflare Workers AI's Whisper large-v3-turbo, on the account already used
   * for R2 and embeddings, is the next rung; the OpenCode gateway's
   * `mimo-v2.6-flash` is the final fallback. Empty values skip a rung; they
   * never break a turn.
   */
  get aiSpeechGeminiApiKey(): string | undefined {
    return read('AI_SPEECH_GEMINI_API_KEY')?.trim() || undefined;
  },
  get aiSpeechAccountId(): string | undefined {
    return read('AI_SPEECH_ACCOUNT_ID')?.trim() || undefined;
  },
  get aiSpeechApiKey(): string | undefined {
    return read('AI_SPEECH_API_KEY')?.trim() || undefined;
  },
  /**
   * The member Telegram bot (ADR 0301). Both empty leaves the door off: the
   * account row refuses to start a link, no outbox row is sent, and every
   * other door behaves exactly as before.
   */
  get telegramMemberBotToken(): string | undefined {
    return read('TELEGRAM_MEMBER_BOT_TOKEN')?.trim() || undefined;
  },
  get telegramMemberBotUsername(): string | undefined {
    return read('TELEGRAM_MEMBER_BOT_USERNAME')?.trim().replace(/^@/, '') || undefined;
  },
  get pushEndpointAllowlist(): string[] {
    const raw = read('PUSH_ENDPOINT_ALLOWLIST')?.trim();
    return (raw && raw.length > 0 ? raw : DEFAULT_PUSH_ENDPOINT_ALLOWLIST)
      .split(',')
      .map((e) => e.trim())
      .filter((e) => e.length > 0);
  },
};
