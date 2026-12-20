import { expect, test, type Page } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * The gate for issue #2548: the bell's unread badge and the bottom bar's Chats
 * badge painted 10px bold white on Tailwind `rose-500` (#ff2357) at 3.73:1 —
 * below WCAG 2.2 SC 1.4.3's 4.5:1 for normal text. Both now render the shared
 * `UnreadBadge` on the declared `--unread-badge` / `--unread-badge-foreground`
 * pair, and this measures the painted pixels in both themes at the launch
 * viewport, because a class-copied pair is exactly what the tokens cannot see.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

const BELL_BADGE = '[data-visual="chrome-bell"] [data-unread-badge]';
const CHATS_BADGE = '[data-visual="chrome-tab-chats"] [data-unread-badge]';
const BELL_LINK = '[data-visual="chrome-bell"]';

const NOTIFICATION_COUNT = 120;
const CHAT_MESSAGES = 130;
const CHAT_CONVERSATIONS = 120;

type Channels = [number, number, number, number];

type BadgeMeasurement = {
  text: string;
  computedColor: string;
  computedBackground: string;
  resolvedFg: number[];
  resolvedBg: number[];
  fontSize: string;
  fontWeight: string;
  contrastRatio: number;
};

/**
 * The counts are stubbed so the test does not depend on the fixture account's
 * unread rows: every state has both badges rendered, both capped at `99+`.
 */
async function stubUnreadCounts(page: Page): Promise<void> {
  await page.route('**/api/notifications/unread-count', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: NOTIFICATION_COUNT }),
    })
  );
  await page.route('**/api/chats/unread-count', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: CHAT_MESSAGES, conversations: CHAT_CONVERSATIONS }),
    })
  );
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      response,
      json: {
        ...body,
        chatUnread: { messages: CHAT_MESSAGES, conversations: CHAT_CONVERSATIONS },
        notificationsUnread: NOTIFICATION_COUNT,
      },
    });
  });
}

async function measureBadge(page: Page, selector: string): Promise<BadgeMeasurement> {
  return page.evaluate((query) => {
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

    const badge = document.querySelector(query);
    if (!badge) throw new Error(`no unread badge at ${query}`);
    const style = getComputedStyle(badge);
    const rawInk = channels(style.color);
    const rawBackground = channels(style.backgroundColor);
    const fill = rawBackground[3] < 1 ? over(rawBackground, surfaceUnder(badge)) : rawBackground;
    const ink = rawInk[3] < 1 ? over(rawInk, fill) : rawInk;

    return {
      text: (badge.textContent ?? '').trim(),
      computedColor: style.color,
      computedBackground: style.backgroundColor,
      resolvedFg: ink.slice(0, 3),
      resolvedBg: fill.slice(0, 3),
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      contrastRatio: ratio(ink, fill),
    };
  }, selector);
}

test('both unread badges clear 4.5:1 in dark and light', async ({ page, baseURL }) => {
  test.skip(
    !process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD,
    'needs E2E_TEST_EMAIL and E2E_TEST_PASSWORD'
  );
  test.setTimeout(180_000);

  await stubUnreadCounts(page);
  await signIn(page.context(), baseURL!);

  await page.goto('/athkar');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator(BELL_BADGE)).toHaveText('99+');
  await expect(page.locator(CHATS_BADGE)).toHaveText('99+');
  await expect(page.locator(BELL_LINK)).toHaveAttribute(
    'aria-label',
    `الإشعارات (${NOTIFICATION_COUNT} غير مقروء)`
  );

  for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.evaluate(() => localStorage.setItem('roy-appearance', 'light'));
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator(BELL_BADGE)).toHaveText('99+');
      await expect(page.locator(CHATS_BADGE)).toHaveText('99+');
    }

    for (const [name, selector] of [
      ['bell', BELL_BADGE],
      ['chats', CHATS_BADGE],
    ] as const) {
      const measured = await measureBadge(page, selector);
      console.log(
        `UNREAD_BADGE ${theme}/${name} ${measured.contrastRatio.toFixed(2)}:1 ` +
          `fg=${measured.computedColor} bg=${measured.computedBackground} ` +
          `resolvedFg=${measured.resolvedFg.join(',')} resolvedBg=${measured.resolvedBg.join(',')} ` +
          `font=${measured.fontSize}/${measured.fontWeight}`
      );
      expect(measured.text, `${theme}/${name} should clamp the count`).toBe('99+');
      expect(
        measured.contrastRatio,
        `${theme}/${name} badge: ${JSON.stringify(measured)}`
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});
