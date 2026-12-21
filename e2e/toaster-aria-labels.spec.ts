import { test, expect } from '@playwright/test';

import { TOASTER_COPY } from '../frontend/ui/shared/toaster-copy';

/**
 * #2252: the shell toast is mounted inside the Arabic document, but sonner's
 * defaults named the live region and its dismiss control in English. Both names
 * come from `shared/copy/toaster.json`; this reads them from the accessibility
 * tree on the real `/notes` surface in both appearance themes.
 */

const THEMES = ['dark', 'light'] as const;

test.describe('toast accessible names', () => {
  test.use({ viewport: { width: 393, height: 852 }, locale: 'ar' });

  for (const theme of THEMES) {
    test(`the region and close control are Arabic and inherit lang="ar" in ${theme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((value) => localStorage.setItem('roy-appearance', value), theme);

      await page.goto('/notes');
      await expect(page.locator('[data-notes-ready="true"]')).toBeAttached();

      // Mount the lazy toaster before the toast is emitted: sonner's store
      // does not replay toasts created before a Toaster subscribed.
      await page.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
      await expect(page.locator('section[aria-label]')).toBeAttached();

      await page.locator('#btn-new-note').dispatchEvent('click');
      await expect(page.locator('#composer-note-body')).toBeVisible();
      await page.getByRole('button', { name: 'إنشاء الملاحظة' }).click();
      await expect(page.getByText('اكتب نصًّا للملاحظة')).toBeVisible();

      const region = page.getByRole('region', { name: TOASTER_COPY.region });
      await expect(region).toBeAttached();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      const regionInfo = await region.evaluate((element) => ({
        label: element.getAttribute('aria-label'),
        lang: element.getAttribute('lang'),
        documentLang: document.documentElement.lang,
      }));
      expect(regionInfo.label).toBe(TOASTER_COPY.region);
      expect(regionInfo.label).not.toMatch(/Notifications|alt\+T/);
      expect(regionInfo.lang).toBeNull();
      expect(regionInfo.documentLang).toBe('ar');

      const close = page.getByRole('button', { name: TOASTER_COPY.close });
      await expect(close).toBeVisible();
      const closeInfo = await close.evaluate((element) => ({
        label: element.getAttribute('aria-label'),
        lang: element.getAttribute('lang'),
      }));
      expect(closeInfo.label).toBe(TOASTER_COPY.close);
      expect(closeInfo.label).not.toMatch(/Close toast/i);
      expect(closeInfo.lang).toBeNull();

      const buttonLabels = await region
        .getByRole('button')
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
      expect(buttonLabels).toEqual([TOASTER_COPY.close]);
    });
  }
});
