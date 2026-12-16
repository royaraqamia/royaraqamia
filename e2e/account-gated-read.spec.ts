import { expect, test, type Route } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * #1882: a gated account page may not say "empty" while its own read is still
 * in flight. The audit measured the empty sentence arriving at ~300 ms with the
 * response at ~3.5 s on a free Render origin; the wait is seconds, not a frame.
 *
 * Each read is held open, the empty node is checked at 0.5 s and 2.5 s, and only
 * then is the route answered with zero rows. `/account/links` is the control:
 * the shape both pages are expected to match.
 */
interface GatedSurface {
  path: string;
  api: string;
  empty: string;
  busy: string;
  error: string;
  failure: string;
  answer: unknown;
}

const SURFACES: readonly GatedSurface[] = [
  {
    path: '/account/memory',
    api: '**/api/account/memory',
    empty: '[data-visual="memory-empty"]',
    busy: '[data-visual="memory-loading"][aria-busy="true"]',
    error: '[data-visual="memory-error"]',
    failure: 'تعذّر تحميل المحفوظات.',
    answer: {
      facts: [],
      settings: { account: true, product: true, thread: true },
      nextCursor: null,
    },
  },
  {
    path: '/account/blocked',
    api: '**/api/chats/blocks',
    empty: '[data-visual="blocked-empty"]',
    busy: '[data-visual="blocked-loading"][aria-busy="true"]',
    error: '[data-visual="blocked-error"]',
    failure: 'تعذّر تحميل القائمة',
    answer: { success: true, blocked: [] },
  },
];

test.describe('gated account reads', () => {
  test.use({ viewport: { width: 393, height: 852 }, colorScheme: 'dark', locale: 'ar' });

  test.beforeEach(async ({ context, baseURL }) => {
    test.skip(
      !process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD,
      'E2E_TEST_EMAIL and E2E_TEST_PASSWORD are the fixture account'
    );
    await signIn(context, baseURL!);
  });

  for (const surface of SURFACES) {
    test(`${surface.path} does not claim to be empty while its read is held`, async ({ page }) => {
      test.setTimeout(90_000);
      const held: Route[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      await page.route(surface.api, async (route) => {
        held.push(route);
        await gate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(surface.answer),
        });
      });

      try {
        await page.goto(surface.path);
        await expect.poll(() => held.length).toBeGreaterThan(0);

        for (const wait of [500, 2_000]) {
          await page.waitForTimeout(wait);
          await expect(page.locator(surface.empty)).toHaveCount(0);
          await expect(page.locator(surface.busy)).toBeVisible();
        }

        release();
        const empty = page.locator(surface.empty);
        await expect(empty).toHaveCount(1);
        await expect(empty).toHaveAttribute('role', 'status');
        await expect(empty).toHaveAttribute('aria-live', 'polite');
        await expect(page.locator(surface.busy)).toHaveCount(0);
      } finally {
        // A failed assertion must not leave the page's fetch hanging.
        release();
      }
    });
  }

  for (const surface of SURFACES) {
    test(`${surface.path} paints its failure contract when the cold read answers 500`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await page.route(surface.api, (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: surface.failure }),
        })
      );

      await page.goto(surface.path);

      const alert = page.locator(surface.error);
      await expect(alert).toBeVisible();
      await expect(alert).toHaveAttribute('role', 'alert');
      await expect(alert).toHaveText(surface.failure);
      await expect(page.locator(surface.busy)).toHaveCount(0);
    });
  }

  test('/account/memory paints its failure contract when the cold read is aborted', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.route('**/api/account/memory', (route) => route.abort('failed'));

    await page.goto('/account/memory');

    const alert = page.locator('[data-visual="memory-error"]');
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).not.toBeEmpty();
    await expect(page.locator('[data-visual="memory-loading"]')).toHaveCount(0);
  });

  test('/account/links keeps its busy skeleton contract', async ({ page }) => {
    await page.goto('/account/links', { waitUntil: 'commit' });
    const skeleton = page.locator('[data-local-store-skeleton="true"]');
    await expect(skeleton.first()).toHaveAttribute('aria-busy', 'true');
    await expect(skeleton).toHaveCount(0);
  });
});
