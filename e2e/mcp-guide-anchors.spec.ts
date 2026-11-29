import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { test, expect, type Page } from '@playwright/test';

/**
 * The guide's steps are addressable (ADR-0147): `#install`, `#connect` and the
 * per-client sections survive a refresh and can be shared. The section must land
 * clear of the fixed top bar, hence the scroll margin.
 */

test('a step is reachable by its own hash', async ({ page }) => {
  await page.goto('/mcp/guide#install');
  const install = page.locator('#install');
  await expect(install).toBeVisible();
  await expect(install.getByRole('heading', { name: 'عنوان الخادم' })).toBeVisible();
  // The fixed nav is 64px: a heading under it is not the screen the link names.
  const top = (await install.boundingBox())?.y ?? 0;
  expect(top).toBeGreaterThanOrEqual(56);
});

test('the connect step has its own hash too', async ({ page }) => {
  await page.goto('/mcp/guide#connect');
  await expect(page.locator('#connect')).toBeVisible();
  await expect(
    page.locator('#connect').getByRole('heading', { name: 'Claude Code' })
  ).toBeVisible();
});

/**
 * A control may sit beside a code block but never on its text. Glyphs are
 * measured one character at a time (`Range.getClientRects`), clipped to the
 * scrollport: an absolutely positioned button over a `pre` hides the characters
 * under it, while a row above the `pre` cannot cover any of them at any scroll
 * offset.
 */
async function measureBlocks(page: Page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll('pre')).map((pre) => {
      const button = pre.parentElement?.querySelector('button[aria-label]');
      if (!button) throw new Error('a code block has no copy button');
      const box = button.getBoundingClientRect();
      const port = pre.getBoundingClientRect();
      const under: string[] = [];
      let overlapAreaPx = 0;

      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.data.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          for (const glyph of Array.from(range.getClientRects())) {
            const left = Math.max(glyph.left, port.left);
            const right = Math.min(glyph.right, port.right);
            const top = Math.max(glyph.top, port.top);
            const bottom = Math.min(glyph.bottom, port.bottom);
            const width = Math.min(right, box.right) - Math.max(left, box.left);
            const height = Math.min(bottom, box.bottom) - Math.max(top, box.top);
            if (width > 0 && height > 0) {
              overlapAreaPx += width * height;
              under.push(node.data.charAt(i));
            }
          }
        }
      }

      return {
        firstLine: ((pre.textContent ?? '').trim().split('\n').at(0) ?? '').slice(0, 60),
        textUnderButton: under.join(''),
        overlapAreaPx: Math.round(overlapAreaPx),
        button: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          w: Math.round(box.width),
          h: Math.round(box.height),
        },
      };
    });
  });
}

// Spelled out as escapes so the asserted names are the exact Arabic labels the
// guide renders, independent of editor or font normalisation.
const COPY_NAMES = [
  '\u0646\u0633\u062E \u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u062E\u0627\u062F\u0645',
  '\u0646\u0633\u062E \u0623\u0645\u0631 Claude Code',
  '\u0646\u0633\u062E \u062A\u0643\u0648\u064A\u0646 OpenCode',
  '\u0646\u0633\u062E \u0623\u0645\u0631 Codex',
  '\u0646\u0633\u062E \u062A\u0643\u0648\u064A\u0646 Codex',
];

test.describe('the copy control clears the code', () => {
  for (const width of [393, 320]) {
    test.describe(`at ${width}px`, () => {
      test.use({
        viewport: { width, height: 852 },
        deviceScaleFactor: 2.75,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
        locale: 'ar',
        timezoneId: 'Asia/Riyadh',
      });

      test('no button covers a code block’s text', async ({ page }) => {
        await page.goto('/mcp/guide');
        await expect(page.locator('pre')).toHaveCount(5);

        const blocks = await measureBlocks(page);
        const covered = blocks.filter((block) => block.overlapAreaPx > 0);
        expect(covered, JSON.stringify(covered)).toEqual([]);
      });

      if (width === 393) {
        test('the Claude command’s first line is whole', async ({ page }, testInfo) => {
          await page.goto('/mcp/guide');

          const shot = await page.screenshot({ animations: 'disabled', caret: 'hide' });
          await testInfo.attach('mcp-guide-copy-393.png', {
            body: shot,
            contentType: 'image/png',
          });
          const dir = join(process.cwd(), 'e2e/screenshots');
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, 'mcp-guide-copy-393.png'), shot);

          const claude = (await measureBlocks(page))[1];
          expect(claude?.textUnderButton).toBe('');
          expect(claude?.firstLine).toContain('claude mcp add --transport http royaraqamia');
        });
      }

      test('the button keeps its box, name and full clipboard text', async ({ page }) => {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto('/mcp/guide');
        await expect(page.locator('pre')).toHaveCount(5);

        for (const [index, name] of COPY_NAMES.entries()) {
          const code = ((await page.locator('pre').nth(index).textContent()) ?? '')
            .trim()
            .replace(/\r\n/g, '\n');
          const button = page.getByRole('button', { name });
          await expect(button).toHaveCount(1);
          const box = await button.boundingBox();
          expect(box?.width).toBe(40);
          expect(box?.height).toBe(40);

          await button.click();
          await expect
            .poll(async () =>
              (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')
            )
            .toBe(code);
        }
      });
    });
  }
});
