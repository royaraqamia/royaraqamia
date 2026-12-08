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
  await page.getByRole('radio', { name: 'حسب النِّظام' }).click();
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

/**
 * The chrome and the apps sheet are the two places a dark-only class string is
 * easiest to miss: both are drawn before any page content, and both were
 * grey-on-grey in light until #2114. A token assertion cannot see a component
 * that names `neutral-300` directly, so this measures the rendered pair.
 */
test('the shell trigger and the apps sheet clear AA in light', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'light'), STORAGE_KEY);
  await page.goto('/');

  /** Text over its own composited background, the way the eye reads it. */
  const textRatio = (element: Element) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no 2d canvas');
    const rgba = (value: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const overWhite = [...context.getImageData(0, 0, 1, 1).data];
      context.fillStyle = '#000000';
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const overBlack = [...context.getImageData(0, 0, 1, 1).data];
      const [whiteRed = 0, whiteGreen = 0, whiteBlue = 0] = overWhite;
      const [blackRed = 0, blackGreen = 0, blackBlue = 0] = overBlack;
      const delta = Math.max(whiteRed - blackRed, whiteGreen - blackGreen, whiteBlue - blackBlue);
      const alpha = 1 - delta / 255;
      return {
        r: blackRed / alpha,
        g: blackGreen / alpha,
        b: blackBlue / alpha,
        a: alpha,
      };
    };
    const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const linear = (channel: number) => {
        const srgb = channel / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };

    const root = rgba(getComputedStyle(document.body).backgroundColor);
    if (root.a < 0.99) Object.assign(root, rgba('#ffffff'));

    const layers: ReturnType<typeof rgba>[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (getComputedStyle(node).backgroundImage !== 'none') continue;
      const layer = rgba(getComputedStyle(node).backgroundColor);
      if (layer.a <= 0.004) continue;
      layers.push(layer);
      if (layer.a > 0.99) break;
    }
    const background = layers.reduceRight(
      (base, layer) => ({
        r: layer.r * layer.a + base.r * (1 - layer.a),
        g: layer.g * layer.a + base.g * (1 - layer.a),
        b: layer.b * layer.a + base.b * (1 - layer.a),
        a: 1,
      }),
      root
    );

    const color = rgba(getComputedStyle(element).color);
    const text =
      color.a < 1
        ? {
            r: color.r * color.a + background.r * (1 - color.a),
            g: color.g * color.a + background.g * (1 - color.a),
            b: color.b * color.a + background.b * (1 - color.a),
            a: 1,
          }
        : color;

    const first = luminance(text);
    const second = luminance(background);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };

  const trigger = page.locator('[data-visual="chrome-services"] span').first();
  await expect(trigger).toBeVisible();
  expect(await trigger.evaluate(textRatio)).toBeGreaterThanOrEqual(4.5);

  await page.locator('[data-visual="chrome-services"]').click();
  const action = page.locator('[data-visual="services-row-action"]').first();
  await expect(action).toBeVisible();
  expect(await action.evaluate(textRatio)).toBeGreaterThanOrEqual(4.5);
});
