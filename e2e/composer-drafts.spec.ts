import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * The unsent words of the chat and comment composers survive a reload
 * (ADR-0264).
 *
 * The browser is the only honest proof: the value lives in the identity's
 * `drafts__…` Local Store, so a component test can show the hook's contract but
 * only a real document reload shows the member their sentence again. The spec
 * types into both fields, reloads, reads them back, and wipes them so the same
 * account can run it again.
 *
 * Gated behind CHATS_OFFLINE_E2E=1 like the other live-project specs: it signs
 * in with the E2E account, creates a post for the comment half, and needs the
 * chats fixture `e2e/setup-test-user.ts` creates.
 */

const ENABLED = process.env.CHATS_OFFLINE_E2E === '1';

test.skip(!ENABLED, 'requires CHATS_OFFLINE_E2E=1 (live Supabase + auth)');

const FIXTURE_PEER = 'E2E Peer';

/** The Tiptap editor both composers draw. */
const FIELD = '[role="textbox"]';

async function waitForDraftWrite(page: Page): Promise<void> {
  // The hook writes after a 400 ms pause; the round trip to IndexedDB is local.
  await page.waitForTimeout(700);
}

test('a chat draft survives a reload', async ({ context, page, baseURL }) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);

  await page.goto(`${baseURL}/chats`, { waitUntil: 'domcontentloaded' });
  const rows = page.locator('a[href^="/chats/"]').filter({ hasText: FIXTURE_PEER });
  if ((await rows.count()) === 0) {
    test.skip(true, 'the chats fixture is missing (run e2e/setup-test-user.ts)');
  }

  const href = await rows.first().getAttribute('href');
  await page.goto(`${baseURL}${href}`, { waitUntil: 'domcontentloaded' });

  const field = page.locator(FIELD).first();
  const draft = `مسودة محادثة ${Date.now()}`;
  await field.fill(draft);
  await waitForDraftWrite(page);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator(FIELD).first()).toContainText(draft);

  // Leave the thread as it was for the next spec (and for the shared account).
  await page.locator(FIELD).first().fill('');
  await waitForDraftWrite(page);
});

test('a first message to the assistant survives a reload', async ({ context, page, baseURL }) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);

  await page.goto(`${baseURL}/chats/new`, { waitUntil: 'domcontentloaded' });
  const field = page.locator(FIELD).first();
  const draft = `رسالة أولى ${Date.now()}`;
  await field.fill(draft);
  await waitForDraftWrite(page);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator(FIELD).first()).toContainText(draft);

  await page.locator(FIELD).first().fill('');
  await waitForDraftWrite(page);
});

test('a comment draft survives a reload', async ({ context, page, baseURL }) => {
  test.setTimeout(180_000);
  await signIn(context, baseURL!);

  const slug = `e2e-composer-draft-${Date.now()}`;
  const created = await context.request.post(`${baseURL}/api/community/posts`, {
    data: { slug, content: 'منشور لاختبار مسودة التعليق', status: 'published' },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const post = await created.json();

  try {
    await page.goto(`${baseURL}/community/${slug}`, { waitUntil: 'domcontentloaded' });

    const dock = page.locator('[data-visual="community-comment-dock"]');
    const field = dock.locator(FIELD);
    const draft = `مسودة تعليق ${Date.now()}`;
    await field.fill(draft);
    await waitForDraftWrite(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('[data-visual="community-comment-dock"]').locator(FIELD)
    ).toContainText(draft);

    await page.locator('[data-visual="community-comment-dock"]').locator(FIELD).fill('');
    await waitForDraftWrite(page);
  } finally {
    await context.request.delete(`${baseURL}/api/community/posts/${post.id}`);
  }
});
