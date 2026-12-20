import { test, expect } from '@playwright/test';

import { signIn } from './sign-in';
import { LINK_ROW_CARD_COPY } from '../frontend/ui/linksnap/link-row-card-copy';

/**
 * #2629: the owned-link analytics toggle loses its accessible name below
 * Tailwind's `sm` breakpoint (640 px). The only text label is `hidden sm:inline`,
 * the icons are aria-hidden, and the button carried no aria-label — so at the
 * 393 x 852 launch viewport every row exposed a nameless button, one per row.
 *
 * The rows are answered at the sync read the Local Store pulls on open, so the
 * accessibility tree is checked at both the phone and tablet widths without
 * depending on whatever links the fixture account happens to hold.
 */

const SYNC_READ = '**/linksnap/api/links/sync*';
const ANALYTICS_READ = '**/linksnap/api/analytics/**';

const FIXTURE_LINKS = [
  {
    clientId: 'e2e-2629-first',
    code: 'e2e2629a',
    originalUrl: 'https://example.com/first',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    isBlocked: false,
    expiresAt: null,
    status: 'active',
    passwordProtected: false,
    deletedAt: null,
  },
  {
    clientId: 'e2e-2629-second',
    code: 'e2e2629b',
    originalUrl: 'https://example.com/second',
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    isBlocked: false,
    expiresAt: null,
    status: 'active',
    passwordProtected: false,
    deletedAt: null,
  },
];

const EMPTY_ANALYTICS = {
  totalClicks: 0,
  recentClicks: [],
  clicksByDate: [],
  topReferrers: [],
  device: { devices: [], os: [], browsers: [] },
};

test.describe('owned-link row controls', () => {
  test.use({ viewport: { width: 393, height: 852 }, locale: 'ar' });

  test.beforeEach(async ({ page, context, baseURL }) => {
    test.skip(
      !process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD,
      'E2E_TEST_EMAIL and E2E_TEST_PASSWORD are the fixture account'
    );
    await signIn(context, baseURL!);
    await page.route(SYNC_READ, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          links: FIXTURE_LINKS,
          cursor: null,
          hasMore: false,
          resetRequired: false,
        }),
      })
    );
    await page.route(ANALYTICS_READ, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ analytics: EMPTY_ANALYTICS }),
      })
    );
    await page.goto('/account/links');
    await expect(page.locator('[data-visual="link-row-analytics"]')).toHaveCount(2);
  });

  test('the analytics toggle is named at the 393 x 852 launch viewport (#2629)', async ({
    page,
  }) => {
    const toggles = page.locator('[data-visual="link-row-analytics"]');

    // The visible label is hidden below `sm`: the name has to come from
    // somewhere the accessibility tree reads, not from that span's text node.
    await expect(toggles.first().locator('span')).toBeHidden();

    for (const toggle of await toggles.all()) {
      await expect(toggle).toHaveAccessibleName(LINK_ROW_CARD_COPY.analyticsAction);
    }

    // The accessibility snapshot itself carries no bare `- button` — one
    // nameless control per row was the regression.
    const snapshot = await page.locator('main').ariaSnapshot();
    expect(snapshot).not.toMatch(/^\s*- button\s*$/m);
    const namedToggle = `- button "${LINK_ROW_CARD_COPY.analyticsAction}"`;
    expect(snapshot.split(namedToggle).length - 1).toBeGreaterThanOrEqual(2);
  });

  test('the toggle keeps its name, expansion state and desktop label at 768 px (#2629)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 852 });
    const toggles = page.locator('[data-visual="link-row-analytics"]');
    const first = toggles.first();

    await expect(first).toHaveAccessibleName(LINK_ROW_CARD_COPY.analyticsAction);
    for (const toggle of await toggles.all()) {
      await expect(toggle).toHaveAccessibleName(LINK_ROW_CARD_COPY.analyticsAction);
    }

    const label = first.locator('span');
    await expect(label).toBeVisible();
    await expect(label).toHaveText(LINK_ROW_CARD_COPY.analyticsAction);

    const controls = await first.getAttribute('aria-controls');
    expect(controls).toMatch(/^analytics-panel-e2e2629[ab]$/);

    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await first.click();
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await expect(first).toHaveAttribute('aria-controls', controls!);
    await expect(first).toHaveAccessibleName(LINK_ROW_CARD_COPY.analyticsAction);
    await expect(page.locator(`#${controls}`)).toBeAttached();

    await first.click();
    await expect(first).toHaveAttribute('aria-expanded', 'false');
  });
});
