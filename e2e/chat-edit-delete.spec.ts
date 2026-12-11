import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * The chat edit and delete flows driven through the real UI (#2072, #2073).
 *
 * Gated behind CHATS_OFFLINE_E2E=1 for the same reason as `chats-offline.spec.ts`:
 * it needs a live Supabase project, the E2E account and the peer thread created
 * by `e2e/setup-test-user.ts`. The age-limit case rewrites `createdAt` in the
 * messages response rather than waiting a day: it checks the client gate, while
 * the database gate is asserted by `supabase/tests/chats_test.sql` and the
 * migration-shape test.
 */

const ENABLED = process.env.CHATS_OFFLINE_E2E === '1';
const FIXTURE_PEER = 'E2E Peer';

test.skip(!ENABLED, 'requires CHATS_OFFLINE_E2E=1 (live Supabase + auth)');

async function openFixtureThread(page: Page, baseURL: string): Promise<string> {
  await page.goto(`${baseURL}/chats`, { waitUntil: 'domcontentloaded' });
  const rows = page.locator('a[href^="/chats/"]').filter({ hasText: FIXTURE_PEER });
  if ((await rows.count()) === 0) {
    test.skip(true, 'the chats fixture is missing (run e2e/setup-test-user.ts)');
  }
  const href = await rows.first().getAttribute('href');
  if (!href) throw new Error('the fixture row has no chat link');
  await page.goto(`${baseURL}${href}`, { waitUntil: 'domcontentloaded' });
  return href.split('/').filter(Boolean).pop()!;
}

async function send(page: Page, body: string) {
  const composer = page.getByRole('textbox', { name: 'اكتب رسالتك' });
  await expect(composer).toBeVisible();
  await composer.fill(body);
  await page.getByRole('button', { name: 'إرسال' }).click();
  const bubble = page.locator('[data-chat-message]').filter({ hasText: body });
  await expect(bubble).toBeVisible();
  await expect(bubble.getByText('قيد الإرسال')).toHaveCount(0);
  return bubble;
}

test('an own message can be edited inside the window and the mark survives a reload', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);
  await openFixtureThread(page, baseURL!);

  const original = `E2E-edit-${Date.now()}`;
  const edited = `${original}-معدّل`;
  const bubble = await send(page, original);

  await bubble.getByRole('button', { name: 'تعديل الرسالة' }).click();
  const composer = page.getByRole('textbox', { name: 'اكتب رسالتك' });
  await expect(composer).toHaveValue(original);
  await composer.fill(edited);
  await page.getByRole('button', { name: 'حفظ' }).click();
  // The field is the composer's again: the saved body is the row's, not a
  // draft waiting to be sent a second time (ADR-0248, decision 3).
  await expect(composer).toHaveValue('');

  const changed = page.locator('[data-chat-message]').filter({ hasText: edited });
  await expect(changed).toContainText('عُدّلت');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-chat-message]').filter({ hasText: edited })).toContainText(
    'عُدّلت'
  );
});

test('the edit action is hidden once the message is past the window', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);
  await openFixtureThread(page, baseURL!);

  const body = `E2E-old-${Date.now()}`;
  const bubble = await send(page, body);
  const id = await bubble.getAttribute('data-chat-message');
  if (!id) throw new Error('the sent bubble has no server id');

  const pattern = '**/api/chats/*/messages*';
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const handler = async (route: import('@playwright/test').Route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.messages = (payload.messages ?? []).map((message: { id: string; createdAt: string }) =>
      message.id === id ? { ...message, createdAt: old } : message
    );
    await route.fulfill({ response, json: payload });
  };
  await page.route(pattern, handler);
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    const aged = page.locator(`[data-chat-message="${id}"]`);
    await expect(aged).toBeVisible();
    await expect(aged.getByRole('button', { name: 'تعديل الرسالة' })).toHaveCount(0);
  } finally {
    await page.unroute(pattern, handler);
  }
});

test('a deleted message vanishes from the thread and from the messages response', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);
  const conversationId = await openFixtureThread(page, baseURL!);

  const body = `E2E-delete-${Date.now()}`;
  const bubble = await send(page, body);
  const id = await bubble.getAttribute('data-chat-message');
  if (!id) throw new Error('the sent bubble has no server id');

  await bubble.getByRole('button', { name: 'حذف الرسالة' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'حذف' }).click();

  await expect(page.locator(`[data-chat-message="${id}"]`)).toHaveCount(0);

  // Both parties read through the same repository method: if the page the API
  // answers no longer carries the row, neither side can draw it.
  const response = await context.request.get(`${baseURL}/api/chats/${conversationId}/messages`);
  expect(response.ok()).toBe(true);
  const payload = await response.json();
  expect((payload.messages ?? []).some((message: { id: string }) => message.id === id)).toBe(false);
});
