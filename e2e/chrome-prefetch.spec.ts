import { expect, test, type Page } from '@playwright/test';

/**
 * The chrome's prefetch policy, measured on the wire (#2174).
 *
 * Every screen mounts the bottom tab bar and the bell, so a `<Link>` that does
 * not opt out prefetches its destination's chunks on the page the member is
 * reading. The audit aborted the `/account` and `/notifications` prefetches on
 * `/athkar` and watched 23.9 KB of client chunks disappear. This spec is the
 * guest's view of that policy: the member-only destinations are not fetched,
 * and the public ones keep the browser's own prefetch.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  isMobile: true,
  hasTouch: true,
  locale: 'ar',
});

/** Every path the router asked for with `?_rsc=`, in request order. */
function watchPrefetch(page: Page) {
  const paths: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.searchParams.has('_rsc')) paths.push(url.pathname);
  });
  return paths;
}

test('a guest reading a page does not prefetch the member-only destinations', async ({ page }) => {
  const prefetched = watchPrefetch(page);

  // An app root wears the full chrome: the tab bar and the bell.
  await page.goto('/athkar');
  await expect(page.locator('[data-bottom-tabbar]')).toBeVisible();
  await expect(page.locator('[data-visual="chrome-bell"]')).toBeVisible();

  // Past the settle window the runtime gate uses.
  await page.waitForTimeout(3_500);

  expect(prefetched.filter((path) => path === '/account')).toHaveLength(0);
  expect(prefetched.filter((path) => path === '/notifications')).toHaveLength(0);
  // Home is public and usable on the next tap, so the browser's default stands.
  expect(prefetched.filter((path) => path === '/').length).toBeLessThanOrEqual(1);
});
