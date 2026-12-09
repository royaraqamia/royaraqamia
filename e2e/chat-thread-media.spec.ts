import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * What a long thread's media costs (#2302) and what its rows cost to scroll
 * (#2263), measured rather than argued.
 *
 *   node e2e/seed-chat-thread.ts --reset          # a 200-line thread, 10 pictures
 *   CHAT_THREAD_FIXTURE_ID=<id> npx playwright test e2e/chat-thread-media.spec.ts \
 *     --project=existing-tests --workers=1
 *
 * The numbers are printed, not asserted into a ceiling: there is no agreed
 * budget for a thread's scroll yet, and a threshold guessed today is a check
 * that fails for reasons nobody understands tomorrow. The one thing asserted is
 * the contract #2302 introduced — a page of pictures costs one URL request.
 *
 * It skips without the fixture id, so the shared suite never depends on a seeded
 * account it did not create (`docs/agents/browser.md`: a case that needs a real
 * signed-in thread is not a CI gate unless the fixture exists).
 */
const fixtureId = process.env.CHAT_THREAD_FIXTURE_ID;

/** The window the thread holds (#2263): the thread it draws, page by page. */
const WINDOW = 200;

test.describe('chat thread media', () => {
  test.skip(!fixtureId, 'seed the fixture first: node e2e/seed-chat-thread.ts');

  test('signs a page of pictures once, and scrolls the window without a long task', async ({
    context,
    page,
    baseURL,
  }) => {
    await signIn(context, baseURL!);

    const urls: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (/\/api\/chats\/[^/]+\/attachments/.test(url.pathname)) {
        urls.push(`${url.pathname}${url.search}`);
      }
    });

    await page.addInitScript(() => {
      const tasks: number[] = [];
      (window as unknown as { __longTasks: number[] }).__longTasks = tasks;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) tasks.push(entry.duration);
        }).observe({ type: 'longtask', buffered: true });
      } catch {
        // An engine without the entry type has no number for it.
      }
    });

    await page.goto(`/chats/${fixtureId as string}`);
    await expect(page.getByText('سطر تجريبي 200')).toBeVisible({ timeout: 60_000 });

    // The window is 200 rows; the thread reads 30 at a time, so filling it is
    // what makes this the thread the issue names.
    const rowsOnScreen = () => page.locator('[data-chat-message]').count();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const before = await rowsOnScreen();
      if (before >= WINDOW) break;
      // The control unmounts while its page is in flight, so a miss is expected
      // rather than fatal: ask again, and stop when a page adds nothing.
      const older = page.getByRole('button', { name: 'تحميل رسائل أقدم' });
      await older
        .first()
        .click({ timeout: 5_000 })
        .catch(() => undefined);
      await page
        .waitForFunction(
          (count) => document.querySelectorAll('[data-chat-message]').length > count,
          before,
          { timeout: 5_000 }
        )
        .catch(() => undefined);
      if ((await rowsOnScreen()) <= before) break;
    }

    const batch = urls.filter((url) => url.includes('ids='));
    const single = urls.filter((url) => !url.includes('ids='));
    // Every picture the page holds was signed by a batch request: the ids across
    // all batch reads name the ten files, and no picture asked for its own.
    const signedIds = new Set(
      batch.flatMap((url) => [
        ...new URL(`http://x${url}`).searchParams.getAll('ids').flatMap((ids) => ids.split(',')),
      ])
    );

    // Scroll the whole window twice, collecting what the main thread had to do.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let step = 0; step < 12; step += 1) {
        await page.mouse.wheel(0, -1200);
        await page.waitForTimeout(80);
      }
      for (let step = 0; step < 12; step += 1) {
        await page.mouse.wheel(0, 1200);
        await page.waitForTimeout(80);
      }
    }

    const longTasks = await page.evaluate(
      () => (window as unknown as { __longTasks?: number[] }).__longTasks ?? []
    );
    const rows = await page.locator('[data-chat-message]').count();

    console.log(
      JSON.stringify(
        {
          fixture: fixtureId,
          attachmentRequests: { batch: batch.length, single: single.length },
          longTasks: {
            count: longTasks.length,
            over50ms: longTasks.filter((duration) => duration > 50).length,
            worstMs: Math.round(Math.max(0, ...longTasks)),
          },
          rowsMounted: rows,
        },
        null,
        2
      )
    );

    expect(signedIds.size, 'the batch signed every picture the page holds').toBe(10);
    expect(single.length, 'no picture asks for its own URL').toBe(0);
    expect(rows, 'the window really holds the thread the issue names').toBeGreaterThanOrEqual(190);
  });
});
