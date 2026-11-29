import { expect, test, type Page } from '@playwright/test';

import { RATES_CONVERTER_COPY } from '@/frontend/ui/rates/rates-converter-copy';
import { RATES_METALS_COPY } from '@/frontend/ui/rates/rates-metals-copy';

/**
 * The picker's search field and option list take their names from the same copy
 * source (#1933). cmdk used to leave the input unnamed and label its list with
 * the English "Suggestions" on an Arabic page.
 */
async function expectNamedPicker(page: Page, id: string, name: string) {
  await page.locator(`#${id}`).click();

  const search = page.locator('[cmdk-input]');
  await expect(search).toBeVisible();
  await expect(search).toHaveAccessibleName(name);
  await expect(page.getByRole('listbox')).toHaveAccessibleName(name);
}

test('every rates currency picker names its search field and option list', async ({ page }) => {
  await page.goto('/rates');

  await expectNamedPicker(page, 'rates-from', RATES_CONVERTER_COPY.listLabel);
  await page.keyboard.press('Escape');

  await expectNamedPicker(page, 'rates-to', RATES_CONVERTER_COPY.listLabel);
  await page.keyboard.press('Escape');

  await expectNamedPicker(page, 'metal-to', RATES_METALS_COPY.listLabel);
});
