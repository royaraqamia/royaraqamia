import { test, expect } from '@playwright/test';

/**
 * The printed Mushaf's boundaries, in a real browser (P5, ADR-0266).
 *
 * Two promises are checked: the boundaries land where the printed Mushaf puts
 * them (page 2 on 2:1, page 3 on 2:6, a juz on 2:142), and a printed page number
 * opens the page itself — the whole page, with the sura it crosses — rather than
 * jumping to that page's first Ayah inside the sura.
 *
 * Marks are read by their `data-` attribute (and Ayat by their qualified id)
 * rather than by Arabic text, so the spec does not depend on how the words are
 * set or on digits.
 */
test('the boundaries are marked, and a page number opens its page', async ({ page }) => {
  await page.goto('/quran/2');

  // The Mushaf's pages inside Al-Baqarah: page 2 opens the sura, page 3 opens 2:6.
  await expect(page.locator('[data-ayah-page="2"]')).toBeVisible();
  await expect(page.locator('[data-ayah-page="3"]')).toBeVisible();
  // And the juz that opens mid-sura, on 2:142.
  await expect(page.locator('[data-ayah-juz="2"]')).toBeVisible();

  // A sajdah says whether the prostration is owed or offered.
  await page.goto('/quran/7');
  await expect(page.locator('[data-ayah-sajda="recommended"]')).toBeVisible();

  // The printed page number a reader already knows, answered with the page.
  await page.goto('/quran');
  await page.getByRole('textbox', { name: 'انتقل إلى صفحة' }).fill('604');
  await page.getByRole('button', { name: 'انتقال' }).click();

  await expect(page).toHaveURL(/\/quran\/page\/604$/);
  // Page 604 opens at 112:1, and the page draws the Ayah and its number.
  await expect(page.locator('#ayah-112-1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'المصحف' })).toHaveAttribute('aria-current', 'page');

  // A page the Mushaf does not have is refused rather than guessed at.
  await page.goto('/quran');
  await page.getByRole('textbox', { name: 'انتقل إلى صفحة' }).fill('605');
  await page.getByRole('button', { name: 'انتقال' }).click();
  // By id rather than role: Next's route announcer is an `alert` too.
  await expect(page.locator('#quran-page-error')).toContainText('الصفحة من 1 إلى 604');
  await expect(page).toHaveURL(/\/quran$/);
});

test('the sura and the printed page are two links, and each says which is open', async ({
  page,
}) => {
  await page.goto('/quran/108');

  const ayahs = page.getByRole('link', { name: 'آيات' });
  const mushaf = page.getByRole('link', { name: 'المصحف' });
  await expect(ayahs).toHaveAttribute('aria-current', 'page');

  await mushaf.click();
  await expect(page).toHaveURL(/\/quran\/page\/\d+$/);
  await expect(page.getByRole('link', { name: 'المصحف' })).toHaveAttribute('aria-current', 'page');

  // Page turning stays inside the page view.
  await page.getByRole('link', { name: 'الصفحة التالية' }).click();
  await expect(page).toHaveURL(/\/quran\/page\/\d+$/);

  await page.getByRole('link', { name: 'آيات' }).click();
  await expect(page).toHaveURL(/\/quran\/\d+$/);
  await expect(page.getByRole('link', { name: 'آيات' })).toHaveAttribute('aria-current', 'page');
});
