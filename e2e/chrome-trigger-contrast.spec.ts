import { expect, test, type Page } from '@playwright/test';

/**
 * The gate for issue #2312: the chrome's `التَّطبيقات` trigger is the only control
 * that says which area a member is in, so its selected state has to be readable
 * on every internal-app route, at the launch viewport, in the palette that
 * paints by default.
 *
 * The selected state is a neutral `--secondary` pill with its label in
 * `--secondary-foreground`; the accent lives on the icon and border, where WCAG
 * 1.4.11 asks 3:1 rather than 1.4.3's 4.5:1. Both numbers are measured on the
 * painted pixels, because that is where the 4.04:1 pairing hid: an undeclared
 * pair between two tokens can only be caught by reading the rendered colours.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

const TRIGGER = '[data-visual="chrome-services"]';

/** The apps rows whose chrome is the top nav, plus a sub-path that keeps it.
 * A row served by a secondary header (`/linksnap`, `/quran/2`, `/verify`,
 * `/mcp/guide`, `/mcp/apps`) paints a back control instead — the repo's own
 * chrome spec puts those on its secondary list — so there is no trigger to
 * measure there. A new app row belongs in this list. */
const ACTIVE_ROUTES = [
  '/news',
  '/rates',
  '/scan',
  '/notes',
  '/habitflow',
  '/quran',
  '/athkar',
  '/spendtrack',
  '/cards',
  '/athkar/evening',
];

type Channels = [number, number, number, number];

type TriggerMeasurement = {
  /** False when the trigger is not painted as a pill (the active branch is gone). */
  filled: boolean;
  labelRatio: number;
  iconRatio: number;
  ink: number[];
  fill: number[];
};

async function measureTrigger(page: Page): Promise<TriggerMeasurement> {
  return page.evaluate((selector) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no 2d canvas');

    // Tailwind serialises colours as `oklab()`; paint one pixel and read it back
    // for the sRGB channels the browser actually drew.
    const channels = (value: string): Channels => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
      return [red ?? 0, green ?? 0, blue ?? 0, (alpha ?? 255) / 255];
    };

    const over = (top: Channels, bottom: Channels): Channels => [
      top[0] * top[3] + bottom[0] * (1 - top[3]),
      top[1] * top[3] + bottom[1] * (1 - top[3]),
      top[2] * top[3] + bottom[2] * (1 - top[3]),
      1,
    ];

    const luminance = ([red, green, blue]: Channels) => {
      const linear = (channel: number) => {
        const srgb = channel / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
    };

    const ratio = (a: Channels, b: Channels) => {
      const first = luminance(a);
      const second = luminance(b);
      return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    };

    // Composite every surface under the element, the way the eye reads a fill
    // that may sit on a translucent bar.
    const surfaceUnder = (element: Element): Channels => {
      const ancestors: Element[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        ancestors.unshift(node);
      }
      let surface: Channels = [0, 0, 0, 1];
      for (const node of ancestors) {
        const background = channels(getComputedStyle(node).backgroundColor);
        if (background[3] > 0) surface = over(background, surface);
      }
      return surface;
    };

    const trigger = document.querySelector(selector);
    if (!trigger) throw new Error(`no trigger at ${selector}`);

    const style = getComputedStyle(trigger);
    const pill = channels(style.backgroundColor);
    const fill = pill[3] < 1 ? over(pill, surfaceUnder(trigger)) : pill;

    const label = trigger.querySelector('span');
    if (!label) throw new Error('the trigger has no label span');
    const rawInk = channels(getComputedStyle(label).color);

    // The first svg is the trigger's own icon; the trailing chevron is not a
    // control and is not held to the non-text threshold.
    const icon = trigger.querySelector('svg');
    if (!icon) throw new Error('the trigger has no icon');
    const rawIcon = channels(getComputedStyle(icon).color);

    return {
      filled: pill[3] > 0,
      labelRatio: ratio(rawInk[3] < 1 ? over(rawInk, fill) : rawInk, fill),
      iconRatio: ratio(rawIcon[3] < 1 ? over(rawIcon, fill) : rawIcon, fill),
      ink: rawInk.slice(0, 3),
      fill: fill.slice(0, 3),
    };
  }, TRIGGER);
}

for (const url of ACTIVE_ROUTES) {
  test(`the active trigger reads its label at 4.5:1 on ${url}`, async ({ page }) => {
    await page.goto(url);

    const measured = await measureTrigger(page);
    expect(measured.filled, `${url}: the trigger is not painted as a pill`).toBe(true);
    expect(measured.labelRatio, `${url}: ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(4.5);
    expect(measured.iconRatio, `${url}: icon ${JSON.stringify(measured)}`).toBeGreaterThanOrEqual(
      3
    );
  });
}

test('the inactive trigger keeps its page ink off an apps route', async ({ page }) => {
  await page.goto('/chats');

  const measured = await measureTrigger(page);
  expect(measured.filled, 'an unrelated route painted the trigger as selected').toBe(false);
  // The audit read 19.26:1 over the bar's own fill; composited over the page the
  // same ink is 17.14:1. Either way the inactive branch is untouched by #2312,
  // so the floor only has to prove it did not become a fill on a page wide of it.
  expect(measured.labelRatio).toBeGreaterThanOrEqual(17);
});

test('the light palette keeps the selected label above its 7.33:1 floor', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('roy-appearance', 'light'));
  await page.goto('/news');

  const measured = await measureTrigger(page);
  expect(measured.filled).toBe(true);
  expect(measured.labelRatio).toBeGreaterThanOrEqual(7.33);
  expect(measured.iconRatio).toBeGreaterThanOrEqual(3);
});
