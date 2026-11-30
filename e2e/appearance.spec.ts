import { expect, test, type Page } from '@playwright/test';

/**
 * The appearance gate (ADR-0239): the stored choice paints before hydration,
 * the account control writes it, and the light palette still carries text at
 * AA. The native shell is dark-only and is not a client of these assertions.
 */

const STORAGE_KEY = 'roy-appearance';

async function theme(page: Page) {
  return page.locator('html').getAttribute('data-theme');
}

test('the account control switches themes and remembers the choice', async ({ page }) => {
  await page.goto('/account');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('radio', { name: 'فاتح' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe('light');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.getByRole('radio', { name: 'داكن' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('a stored light preference is painted before the body exists', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), STORAGE_KEY);
  await page.goto('/account');
  expect(await theme(page)).toBe('light');
  const background = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
  );
  expect(background).toBe('240 20% 98%');
});

test('system mode follows the browser colour scheme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/account');
  await page.getByRole('radio', { name: 'حسب النظام' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('light text clears AA on the page and on a card', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), STORAGE_KEY);
  await page.goto('/account');

  const ratios = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no 2d canvas');
    const channels = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3) as [number, number, number];
    };
    const luminance = ([red, green, blue]: [number, number, number]) => {
      const linear = (channel: number) => {
        const srgb = channel / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
    };
    const ratio = (foreground: string, background: string) => {
      const first = luminance(channels(foreground));
      const second = luminance(channels(background));
      return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    };
    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => `hsl(${root.getPropertyValue(`--${name}`).trim()})`;
    return {
      page: ratio(token('foreground'), token('background')),
      card: ratio(token('card-foreground'), token('card')),
      muted: ratio(token('muted-foreground'), token('card')),
      hint: ratio(token('placeholder'), token('background')),
      selected: ratio(token('selected-foreground'), token('selected')),
    };
  });

  expect(ratios.page).toBeGreaterThanOrEqual(4.5);
  expect(ratios.card).toBeGreaterThanOrEqual(4.5);
  expect(ratios.muted).toBeGreaterThanOrEqual(4.5);
  expect(ratios.hint).toBeGreaterThanOrEqual(4.5);
  expect(ratios.selected).toBeGreaterThanOrEqual(4.5);
});
