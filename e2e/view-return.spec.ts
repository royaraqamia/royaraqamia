import { test, expect } from '@playwright/test';

/**
 * A tab returns to the spot it was left (#2401, ADR-0270).
 *
 * The four destinations are documents again on every arrival, so the offset is
 * a device record: written by the bar on the press that leaves a page, read on
 * the return. The second half of the claim matters as much as the first — an
 * arrival the bar did not announce is a cold visit, and must still start at the
 * top however recently the same page was scrolled.
 */
test.describe('a tab returns to where it was left', () => {
  test.use({ viewport: { width: 393, height: 852 } });

  test('Community keeps its offset; a cold arrival does not', async ({ page, context }) => {
    await page.goto('/community');
    await expect(page.locator('#main-content article').first()).toBeVisible();

    const left = await page.evaluate(() => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      const target = Math.round(Math.min(700, room - 64));
      window.scrollTo(0, target);
      return target;
    });
    // The claim is about a page with somewhere to return to; a hub shorter than
    // this would pass every assertion below without restoring anything.
    expect(left).toBeGreaterThan(200);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(left);

    await page.getByRole('link', { name: 'حسابي' }).click();
    await expect(page).toHaveURL(/\/account$/);

    await page.getByRole('link', { name: 'المجتمع' }).click();
    await expect(page).toHaveURL(/\/community$/);

    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(left - 4);

    // The record is on this device, but this arrival is not a return: a new tab
    // pressed nothing, so it starts where a cold visit always did.
    const cold = await context.newPage();
    await cold.goto('/community');
    await expect.poll(() => cold.evaluate(() => window.scrollY)).toBe(0);
    await cold.close();
  });
});
