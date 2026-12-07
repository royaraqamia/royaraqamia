import { expect, test, type Page } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * A link in a chat message opens outside the document (issue #2230). Driven
 * through the real thread for the same reason as `chat-edit-delete.spec.ts`: it
 * needs a live Supabase project, the E2E account and its peer fixture thread.
 */

const ENABLED = process.env.CHATS_OFFLINE_E2E === '1';
const FIXTURE_PEER = 'E2E Peer';

test.skip(!ENABLED, 'requires CHATS_OFFLINE_E2E=1 (live Supabase + auth)');

async function openFixtureThread(page: Page, baseURL: string) {
  await page.goto(`${baseURL}/chats`, { waitUntil: 'domcontentloaded' });
  const rows = page.locator('a[href^="/chats/"]').filter({ hasText: FIXTURE_PEER });
  if ((await rows.count()) === 0) {
    test.skip(true, 'the chats fixture is missing (run e2e/setup-test-user.ts)');
  }
  const href = await rows.first().getAttribute('href');
  if (!href) throw new Error('the fixture row has no chat link');
  await page.goto(`${baseURL}${href}`, { waitUntil: 'domcontentloaded' });
}

test('a third-party link in a message never takes over the app document', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);
  await openFixtureThread(page, baseURL!);

  const threadUrl = page.url();
  const external = `https://example.com/e2e-chat-link-${Date.now()}`;
  // The assertion is about where the app navigates, not about example.com.
  await context.route(external, (route) => route.abort());

  const composer = page.getByRole('textbox', { name: 'اكتب رسالتك' });
  await expect(composer).toBeVisible();
  await composer.fill(`اقرأ ${external}`);
  await page.getByRole('button', { name: 'إرسال' }).click();
  const bubble = page.locator('[data-chat-message]').filter({ hasText: external });
  await expect(bubble).toBeVisible();
  await expect(bubble.getByText('قيد الإرسال')).toHaveCount(0);

  const link = bubble.getByRole('link', { name: external });
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);

  const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await popup.waitForLoadState('domcontentloaded').catch(() => undefined);

  expect(page.url()).toBe(threadUrl);
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  await popup.close();
});
