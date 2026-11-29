import { expect, test } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * The camera badge's anchor is the page's own utility (issue #1988).
 *
 * `-bottom-0.5` used to be compiled only into the lazily loaded conversation
 * chunk, so a member who had not opened the panel saw the badge sit on the name
 * row instead of on the avatar's corner. Measure the first paint after a
 * localStorage clear: the hint that warms the panel must not be what fixes it.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

test('the camera badge overlaps the avatar on the first paint', async ({ page, baseURL }) => {
  test.setTimeout(120_000);

  await signIn(page.context(), baseURL!);
  await page.goto('/assistant');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const avatar = page.locator('[data-visual="assistant-avatar"]');
  await expect(avatar).toBeVisible();

  const badge = avatar.locator('> span').nth(1);
  const avatarBox = await avatar.boundingBox();
  const badgeBox = await badge.boundingBox();
  expect(avatarBox).not.toBeNull();
  expect(badgeBox).not.toBeNull();
  if (!avatarBox || !badgeBox) throw new Error('the avatar and its badge must both be rendered');

  // A 20 px badge offset by -2 px covers 18 px of the 80 px avatar.
  expect(avatarBox.y + avatarBox.height - badgeBox.y).toBeGreaterThanOrEqual(18);
});
