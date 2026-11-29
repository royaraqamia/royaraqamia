import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { signIn } from './sign-in';

/**
 * #2009 / ADR-0233: a turn outlives the request that started it.
 *
 * The old POST carried the answer, so an aborted request was a lost answer and
 * the cron resumer paid for the whole question a second time. This spec starts
 * a turn, reads one frame, closes the reader, and then checks the two things the
 * product promises: the worker wrote one stored answer, and a reopened reader
 * replays from the frame it last saw rather than starting another turn.
 */
test.describe.configure({ mode: 'serial' });

let worker: ChildProcess | null = null;

test.beforeAll(() => {
  // The runner is a second process in the image; the spec starts the same local
  // command the Compose service runs, against the same test database.
  worker = spawn('npm', ['run', 'worker:turn'], {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
});

test.afterAll(() => {
  worker?.kill('SIGTERM');
  worker = null;
});

test('a closed reader does not cancel the answer; a reopened one replays by cursor', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const email = `assistant-durable-${randomUUID()}@royaraqamia.test`;
  const password = `${randomUUID()}Aa1!`;
  const created = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  expect(created.error, created.error?.message).toBeNull();
  const userId = created.data.user!.id;
  const profile = await supabase.from('users').insert({
    id: userId,
    email,
    name: 'Durable Turn Fixture',
    created_at: new Date().toISOString(),
  });
  expect(profile.error && profile.error.code !== '23505' ? profile.error.message : null).toBeNull();

  try {
    await signIn(page.context(), baseURL!, { email, password });
    await expect
      .poll(async () => (await page.request.get(`${baseURL}/auth/api/session`)).ok())
      .toBe(true);

    const started = await page.request.post(`${baseURL}/api/chats/assistant`, {
      data: {},
    });
    expect(started.ok(), await started.text()).toBe(true);
    const thread = (await started.json()) as { thread?: { id?: string }; id?: string };
    const threadId = thread.thread?.id ?? thread.id;
    expect(threadId).toBeTruthy();

    // The POST is JSON: it starts the turn and names it, it does not carry SSE.
    const turnResponse = await page.request.post(`${baseURL}/api/chats/${threadId}/assistant`, {
      data: { body: 'اشرح لي ما هو القمر بإيجاز.' },
    });
    expect(turnResponse.status()).toBe(202);
    expect(turnResponse.headers()['content-type']).toContain('application/json');
    const turnPayload = (await turnResponse.json()) as { turnId?: string };
    expect(turnPayload.turnId).toBeTruthy();
    const turnId = turnPayload.turnId!;

    // A second send in the same thread is refused with a visible sentence, not
    // silently queued behind the first turn.
    const second = await page.request.post(`${baseURL}/api/chats/${threadId}/assistant`, {
      data: { body: 'سؤال آخر' },
    });
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toContain('ردّ قيد الكتابة');

    // One frame, then an aborted reader — the browser equivalent of a closed
    // tab. The worker owns the turn now, so this must not stop the answer.
    const url = `/api/chats/${threadId}/turns/${turnId}/events?after=0`;
    const firstFrame = await page.evaluate(async (path) => {
      const controller = new AbortController();
      const response = await fetch(path, { signal: controller.signal });
      if (!response.body) return null;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        const match = /^id: (\d+)/m.exec(text);
        if (match) {
          await reader.cancel().catch(() => undefined);
          controller.abort();
          return match[1] ?? null;
        }
      }
      return null;
    }, url);
    expect(firstFrame).toBeTruthy();

    let stored: { body: string | null } | null = null;
    for (let attempt = 0; attempt < 75 && stored === null; attempt += 1) {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('id, turn_id, sender_kind, body')
        .eq('turn_id', turnId)
        .eq('sender_kind', 'agent')
        .maybeSingle();
      expect(error, error?.message).toBeNull();
      stored = (data as { body: string | null } | null) ?? null;
      if (stored === null) await new Promise((resolveTick) => setTimeout(resolveTick, 2_000));
    }
    expect(stored).not.toBeNull();
    expect(stored!.body?.trim().length).toBeGreaterThan(0);

    const row = await supabase.from('agent_turns').select('state, error').eq('id', turnId).single();
    expect(row.error, row.error?.message).toBeNull();
    expect(row.data?.state).toBe('settled');

    // Reopen from the mid-turn cursor. The server replays what was missed and
    // closes on the retained terminal frame; it never starts another turn.
    const replay = await page.request.get(
      `${baseURL}/api/chats/${threadId}/turns/${turnId}/events`,
      { headers: { 'Last-Event-ID': firstFrame! }, timeout: 20_000 }
    );
    expect(replay.ok()).toBe(true);
    expect(await replay.text()).toContain('"type":"done"');

    const answers = await supabase
      .from('chat_messages')
      .select('id', { count: 'exact', head: true })
      .eq('turn_id', turnId)
      .eq('sender_kind', 'agent');
    expect(answers.count).toBe(1);
  } finally {
    const { data: threads } = await supabase
      .from('chat_conversations')
      .select('id')
      .eq('created_by', userId);
    const ids = (threads ?? []).map((item) => item.id as string);
    if (ids.length > 0) {
      await supabase.from('chat_messages').delete().in('conversation_id', ids);
      await supabase.from('chat_participants').delete().in('conversation_id', ids);
      await supabase.from('chat_conversations').delete().in('id', ids);
    }
    await supabase.from('users').delete().eq('id', userId);
    await supabase.auth.admin.deleteUser(userId);
  }
});
