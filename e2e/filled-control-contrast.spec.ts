import { expect, test, type Page } from '@playwright/test';

/**
 * The gate for issue #1669: a filled control's label must clear AA against the
 * fill it is painted on, and for #2358: a field's `::placeholder` and a plain
 * hint are text too. For #2681, a plain text link or badge that paints no fill
 * of its own is measured against the composited surface beneath it. The
 * measurement is the one the audits used — the computed `color` (or
 * `::placeholder` colour) and the composited background of every control, at
 * 393 x 852 and DPR 2.75, `ar`, in both themes — so a class that reintroduces a
 * light `--primary` fill, or an alpha over `--placeholder`, cannot pass by
 * looking fine at a desktop width or in one theme.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  locale: 'ar',
});

const APPEARANCE_STORAGE_KEY = 'roy-appearance';
const HABITFLOW_REMINDER_HINT = '[data-visual="habitflow-reminder-hint"]';

interface Surface {
  name: string;
  url: string;
  /** Runs after navigation and before measuring — the state the audit measured. */
  open?: (page: Page) => Promise<void>;
  /** Selectors of plain text nodes that carry a hint, measured as ink. */
  hints?: string[];
  /** The surface is expected to carry at least this many placeholders. */
  placeholders?: number;
  /** The surface is expected to expose at least this many controls or plain-text marks. */
  controls?: number;
}

const SURFACES: Surface[] = [
  { name: '/quran/999', url: '/quran/999' },
  { name: '/security', url: '/security' },
  { name: '/auth/error', url: '/auth/error' },
  {
    name: '/habitflow (add dialog)',
    url: '/habitflow',
    open: async (page) => {
      await page.locator('#btn-create-habit').click();
      await expect(page.locator('#input-add-habit-name')).toBeVisible();
    },
    hints: [HABITFLOW_REMINDER_HINT],
    placeholders: 1,
  },
  {
    name: '/habitflow (edit dialog)',
    url: '/habitflow',
    open: async (page) => {
      // A guest habit lives in the browser, so the twin dialog is reachable
      // without the fixture account and the run writes nothing to the server.
      await page.locator('#btn-create-habit').click();
      await page.locator('#input-add-habit-name').fill('عادة للتَّدقيق');
      await page.locator('#btn-submit-add-habit').click();
      await page.locator('[aria-label^="إجراءات عادة"]').first().click();
      await page.getByRole('menuitem', { name: 'تعديل العادة' }).click();
      await expect(page.locator('#input-edit-habit-name')).toBeVisible();
    },
    // The edit dialog's field is identified by its label, not a placeholder;
    // the hint below it is the text this surface contributes.
    hints: [HABITFLOW_REMINDER_HINT],
  },
  {
    name: '/mcp/apps?tab=internal',
    url: '/mcp/apps?tab=internal',
    placeholders: 1,
  },
  {
    name: '/linksnap/unlock/audit-check',
    url: '/linksnap/unlock/audit-check',
    controls: 3,
    placeholders: 1,
  },
];

type Channels = [number, number, number, number];

type Measurement = {
  element: string;
  label: string;
  ratio: number;
  ink: number[];
  fill: number[];
};

async function measure(page: Page, hintSelectors: string[]) {
  return page.evaluate(
    ({ hints: selectors }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('no 2d canvas');

      // Tailwind 4 serialises colours as `oklab()`; painting one pixel and reading
      // it back gives the sRGB channels the browser actually drew.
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

      // Walk from the root so each translucent surface composites over the one
      // beneath it, the way the audit resolved a fill sitting on a card.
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

      const record = (element: Element, fill: Channels, rawInk: Channels, label: string) => {
        const ink = rawInk[3] < 1 ? over(rawInk, fill) : rawInk;
        return {
          element: element.tagName.toLowerCase(),
          label: label.slice(0, 48),
          ratio: ratio(ink, fill),
          ink: ink.slice(0, 3) as number[],
          fill: fill.slice(0, 3) as number[],
        };
      };

      const controls: Measurement[] = [];
      const candidates = new Set<Element>();
      const plainText = 'a, [data-visual$="-badge"], .roy-badge';
      for (const selector of [
        '[data-slot="button"]',
        'a',
        'button',
        '[class*="bg-selected"]',
        '[data-visual$="-badge"]',
        '.roy-badge',
      ]) {
        for (const element of document.querySelectorAll(selector)) candidates.add(element);
      }

      for (const element of candidates) {
        if (!(element instanceof HTMLElement)) continue;
        if (element.getClientRects().length === 0) continue;
        const label = (element.textContent ?? '').trim();
        if (label.length === 0) continue;

        const style = getComputedStyle(element);
        const fills: Channels[] = [];
        const background = channels(style.backgroundColor);
        if (background[3] > 0) fills.push(background);
        if (style.backgroundImage !== 'none') {
          const stops = style.backgroundImage.match(
            /\b(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\([^)]*\)/gi
          );
          for (const stop of stops ?? []) {
            const channel = channels(stop);
            if (channel[3] > 0) fills.push(channel);
          }
        }
        const surface = surfaceUnder(element);
        if (fills.length === 0) {
          // Plain text links and badges paint no fill of their own; measure
          // their ink against the composited surface they sit on.
          if (!element.matches(plainText)) continue;
          controls.push(record(element, surface, channels(style.color), label));
          continue;
        }
        for (const raw of fills) {
          const fill = raw[3] < 1 ? over(raw, surface) : raw;
          controls.push(record(element, fill, channels(style.color), label));
        }
      }

      // The placeholder pass (#2358): every visible field with a hint, measured
      // through `::placeholder` and composited over the field's own fill. A call
      // site that overrides the primitive's `placeholder:text-placeholder` with an
      // alpha lands here.
      const placeholders: Measurement[] = [];
      for (const element of document.querySelectorAll('input, textarea')) {
        if (!(element instanceof HTMLElement)) continue;
        if (element.getClientRects().length === 0) continue;
        if (element.getAttribute('aria-hidden') === 'true') continue;
        const placeholder = element.getAttribute('placeholder')?.trim() ?? '';
        if (placeholder.length === 0) continue;

        placeholders.push(
          record(
            element,
            surfaceUnder(element),
            channels(getComputedStyle(element, '::placeholder').color),
            placeholder
          )
        );
      }

      const hintMeasurements: Measurement[] = [];
      for (const selector of selectors) {
        for (const element of document.querySelectorAll(selector)) {
          if (!(element instanceof HTMLElement)) continue;
          if (element.getClientRects().length === 0) continue;
          const label = (element.textContent ?? '').trim();
          if (label.length === 0) continue;
          hintMeasurements.push(
            record(element, surfaceUnder(element), channels(getComputedStyle(element).color), label)
          );
        }
      }

      return { controls, placeholders, hints: hintMeasurements };
    },
    { hints: hintSelectors }
  );
}

const THEMES = [
  { name: 'dark', stored: 'dark' },
  { name: 'light', stored: 'light' },
] as const;

for (const theme of THEMES) {
  test.describe(`${theme.name} theme`, () => {
    test.use({ colorScheme: theme.name });

    // The stored choice is what the root layout bootstraps before first paint,
    // so the palette under measurement is the one the page actually ships.
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => window.localStorage.setItem(key!, value!),
        [APPEARANCE_STORAGE_KEY, theme.stored]
      );
    });

    for (const surface of SURFACES) {
      test(`${surface.name} paints every label, placeholder and hint at 4.5:1`, async ({
        page,
      }) => {
        await page.goto(surface.url);
        await surface.open?.(page);

        const measured = await measure(page, surface.hints ?? []);

        expect(
          measured.controls.length,
          `${surface.name}: expected controls or plain-text marks were not measured`
        ).toBeGreaterThanOrEqual(surface.controls ?? 1);
        expect(
          measured.placeholders.length,
          `${surface.name}: expected placeholders were not measured`
        ).toBeGreaterThanOrEqual(surface.placeholders ?? 0);
        expect(
          measured.hints.length,
          `${surface.name}: expected hints were not measured`
        ).toBeGreaterThanOrEqual(surface.hints?.length ?? 0);

        const failures = [...measured.controls, ...measured.placeholders, ...measured.hints].filter(
          (item) => item.ratio < 4.5
        );
        expect(failures, `${surface.name}: ${JSON.stringify(failures)}`).toHaveLength(0);
      });
    }
  });
}
