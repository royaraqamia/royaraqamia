import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * The Community tab's door is the public hub (issue #2045). The old door showed
 * a sign-in card to every guest and an empty «لم تتابع أحدًا بعد» state to the
 * twenty accounts that followed nobody, while the four published posts were one
 * unlinked route away. These assertions are the product decision in code: a
 * signed-out phone at the tab's viewport sees the posts, the old hub URL is one
 * permanent hop away, and the per-viewer body keeps its own no-store URL.
 */
const HAS_ACCOUNT = Boolean(process.env.E2E_TEST_EMAIL && process.env.E2E_TEST_PASSWORD);

/**
 * The hub is a cached document and the following feed is per-viewer; both must
 * hydrate without React discarding and re-rendering the tree (#2126). Production
 * builds report the mismatch as a minified React error code rather than words.
 */
const HYDRATION_ERROR =
  /hydrat|did not match|didn't match|react\.dev\/errors\/(418|423|425)|React error #(418|423|425)/i;

test.describe('the Community tab opens the public hub', () => {
  test.use({ viewport: { width: 393, height: 852 } });

  test('a guest sees published posts, not a sign-in wall', async ({ page }) => {
    await page.goto('/community');

    const articles = page.locator('#main-content article');
    await expect(articles.first()).toBeVisible();
    expect(await articles.count()).toBeGreaterThanOrEqual(1);

    await expect(page.locator('#main-content a[href^="/community/"]').first()).toHaveAttribute(
      'href',
      /^\/community\/[^/]+$/
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/community$/);
    // The offer is a card below the feed, never a modal on load.
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('both feeds hydrate without mismatch in either theme at both layouts', async ({
    browser,
    baseURL,
  }) => {
    const hydrationErrors: string[] = [];
    const viewports = [
      { width: 393, height: 852 },
      { width: 1280, height: 720 },
    ];

    for (const viewport of viewports) {
      for (const theme of ['light', 'dark'] as const) {
        for (const path of ['/community', '/community/following']) {
          const context = await browser.newContext({ baseURL, viewport });
          await context.addInitScript((value) => {
            try {
              localStorage.setItem('roy-appearance', value);
            } catch {
              // A document without storage still gets the default theme.
            }
            // Move only the browser's clock so a label that reads the time in
            // its first render disagrees with the server's render of it (#2126).
            const realNow = Date.now;
            Date.now = () => realNow() + 5 * 60_000;
          }, theme);
          const page = await context.newPage();
          const seen: string[] = [];
          page.on('pageerror', (error) => {
            if (HYDRATION_ERROR.test(error.message)) seen.push(error.message);
          });
          page.on('console', (message) => {
            if (message.type() === 'error' && HYDRATION_ERROR.test(message.text())) {
              seen.push(message.text());
            }
          });

          try {
            await page.goto(path, { waitUntil: 'networkidle' });
            await page.waitForTimeout(500);
          } finally {
            await context.close();
          }

          for (const message of seen) {
            hydrationErrors.push(`${viewport.width}px ${theme} ${path}: ${message.split('\n')[0]}`);
          }
        }
      }
    }

    expect(hydrationErrors, hydrationErrors.join('\n')).toEqual([]);
  });

  test('the old hub URL and the canonical agree', async ({ request }) => {
    const old = await request.get('/community/explore', { maxRedirects: 0 });
    expect(old.status()).toBe(308);
    expect(old.headers()['location']).toBe('/community');

    const hub = await request.get('/community');
    expect(hub.status()).toBe(200);
    expect(hub.headers()['cache-control']).toMatch(/s-maxage=300/);
  });

  test('a member reaches their feed at its own no-store URL', async ({ browser, baseURL }) => {
    test.skip(!HAS_ACCOUNT, 'needs the shared E2E account');

    const context = await browser.newContext({ viewport: { width: 393, height: 852 } });
    await signIn(context, baseURL!);
    const page = await context.newPage();

    await page.goto('/community');
    await expect(page.locator('#main-content article').first()).toBeVisible();
    const follows = page.locator('#main-content a[href="/community/following"]').first();
    await expect(follows).toBeVisible();
    await follows.click();

    try {
      await expect(page).toHaveURL(/\/community\/following$/);
      const response = await context.request.get(`${baseURL!}/community/following`);
      expect(response.headers()['cache-control']).toContain('no-store');

      // The shared fixture account's follow set is real data, not a seeded
      // fixture: it may have rows or none, and both faces are this one URL.
      // A follower account (the case the audit counted five of) sees its
      // rows here; an account with no follows sees the sentence and a hub link.
      const posts = page.locator('#main-content article');
      if ((await posts.count()) === 0) {
        await expect(page.getByText('لم تتابع أحدًا بعد')).toBeVisible();
      } else {
        await expect(posts.first()).toBeVisible();
      }
      await expect(page.locator('#main-content a[href="/community"]').first()).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
