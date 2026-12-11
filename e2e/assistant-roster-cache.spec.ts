import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import { signIn } from './sign-in';

/**
 * Gate for #2328: the roster's static half is downloaded once per tab.
 *
 * The catalogue is a build artifact — the same bytes for every member — so the
 * picker must not fetch it again when the member opens a specialist's draft and
 * comes back. The member's half (`GET /api/chats/specialists`) stays a small
 * `no-store` answer carrying only the connected app ids; the catalogue half
 * carries no per-member field at all.
 *
 * A fresh fixture account per run keeps the member's connection answer
 * deterministic (nothing connected), and its rows are removed afterwards.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

test('the picker downloads the catalogue once and the member answer carries no roster', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const email = `assistant-roster-${randomUUID()}@royaraqamia.test`;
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
    name: 'Assistant Roster Fixture',
    created_at: new Date().toISOString(),
  });
  expect(profile.error && profile.error.code !== '23505' ? profile.error.message : null).toBeNull();

  const catalogueRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/catalogue/')) catalogueRequests.push(url.pathname);
  });

  try {
    await signIn(page.context(), baseURL!, { email, password });
    await expect
      .poll(async () => (await page.request.get(`${baseURL}/auth/api/session`)).ok())
      .toBe(true);

    await page.goto('/chats/start?tab=team');
    const cards = page.locator('[data-specialist-key]');
    await expect(cards.first()).toBeVisible();
    expect(catalogueRequests).toHaveLength(1);
    const first = catalogueRequests[0]!;

    // The member's answer is the delta alone: no roster, no field a card cannot
    // draw, no per-open catalogue bytes.
    const answered = await page.request.get(`${baseURL}/api/chats/specialists`);
    expect(answered.ok()).toBe(true);
    const payload = (await answered.json()) as Record<string, unknown>;
    expect(payload).toHaveProperty('connectedApps');
    expect(payload).not.toHaveProperty('specialists');

    // Picker → the specialist's draft → back, through the client's own
    // navigation so the module cache is the same tab's, not a full reload. The
    // draft writes nothing until its first message (ADR-0113's amendment).
    await page.locator('[data-specialist-key]').first().click();
    await page.waitForURL(/\/chats\/new\?specialist=/);
    await page.goBack();
    await expect(page.locator('[data-specialist-key]').first()).toBeVisible();

    expect(catalogueRequests).toEqual([first]);
  } finally {
    const { data: threads } = await supabase
      .from('chat_conversations')
      .select('id')
      .eq('created_by', userId);
    const ids = (threads ?? []).map((row) => row.id as string);
    if (ids.length > 0) {
      await supabase.from('chat_messages').delete().in('conversation_id', ids);
      await supabase.from('chat_participants').delete().in('conversation_id', ids);
      await supabase.from('chat_conversations').delete().in('id', ids);
    }
    await supabase.from('usage_events').delete().eq('user_id', userId);
    await supabase.from('users').delete().eq('id', userId);
    await supabase.auth.admin.deleteUser(userId);
  }
});
