import { expect, test, type Page } from '@playwright/test';

/**
 * #2736: inline technical tokens are left-to-right runs inside the guide's RTL
 * prose. Without bidi isolation the leading `~/.` of `~/.codex/config.toml`
 * resolves to the paragraph direction and paints to the right of the filename,
 * so the path reads `codex/config.toml./~`.
 */

const TOKENS = ['opencode.json', '~/.codex/config.toml'];

async function measureToken(page: Page, text: string) {
  const token = page.locator('main p code', { hasText: new RegExp(`^${escapeRegExp(text)}$`) });
  await expect(token).toHaveCount(1);
  await expect(token).toBeVisible();

  const measured = await token.evaluate((element) => {
    const value = element.textContent ?? '';
    const node = element.firstChild as Text;
    const range = document.createRange();
    const leftOf = (index: number) => {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      return range.getBoundingClientRect().left;
    };
    const style = getComputedStyle(element);
    const indexOfTilde = value.indexOf('~');
    const indexOfC = value.indexOf('c');
    return {
      text: value,
      direction: style.direction,
      unicodeBidi: style.unicodeBidi,
      tildeLeft: indexOfTilde >= 0 ? leftOf(indexOfTilde) : null,
      cLeft: indexOfTilde >= 0 ? leftOf(indexOfC) : null,
      indexOfTilde,
      indexOfC,
    };
  });

  return measured;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`at 393 x 852 in ${colorScheme}`, () => {
    test.use({
      viewport: { width: 393, height: 852 },
      deviceScaleFactor: 2.75,
      isMobile: true,
      hasTouch: true,
      colorScheme,
      locale: 'ar',
      timezoneId: 'Asia/Riyadh',
    });

    for (const text of TOKENS) {
      test(`the inline ${text} token reads left to right and is isolated`, async ({ page }) => {
        await page.goto('/mcp/guide');
        const measured = await measureToken(page, text);

        expect(measured.text).toBe(text);
        expect(measured.direction).toBe('ltr');
        expect(measured.unicodeBidi).toBe('isolate');

        if (text.includes('~')) {
          expect(measured.indexOfTilde).toBeGreaterThanOrEqual(0);
          expect(measured.indexOfC).toBeGreaterThan(measured.indexOfTilde);
          expect(measured.tildeLeft).not.toBeNull();
          expect(measured.cLeft).not.toBeNull();
          expect(measured.tildeLeft!).toBeLessThan(measured.cLeft!);
        }
      });
    }
  });
}
