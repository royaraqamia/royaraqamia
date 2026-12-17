import { test, expect } from '@playwright/test';

/**
 * #2614: the Community roster repeats one follow control per member, and its
 * accessible name is the only thing that tells one row from another. Every
 * face names its member after the visible action, so two rows never announce
 * the same bare «متابعة».
 */

test.use({ viewport: { width: 393, height: 852 } });

for (const route of ['/community', '/community/following']) {
  test(`the roster names each follow control after its member on ${route}`, async ({ page }) => {
    await page.goto(route);

    const controls = page.getByRole('button', { name: /^متابعة / });
    await expect(controls.first()).toBeVisible();
    expect(await controls.count()).toBeGreaterThan(1);

    // The verb alone is not a name: no row answers to «متابعة» by itself.
    await expect(page.getByRole('button', { name: 'متابعة', exact: true })).toHaveCount(0);

    const names = await controls.evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label') ?? '')
    );
    for (const name of names) {
      expect(name).toMatch(/^متابعة \S/);
    }
    expect(new Set(names).size).toBe(names.length);
  });
}
