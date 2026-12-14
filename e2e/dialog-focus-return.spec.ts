import { expect, test, type Locator, type Page } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * Gate for #1647 (WCAG 2.4.3): a dialog opened from a plain button has no Radix
 * trigger to restore focus to, so closing it used to drop focus on `<body>`.
 * The measurement is the one the audit used — 393 x 852 at DPR 2.75, dark,
 * `ar` — and it covers every dismissal path, not only Escape.
 */
test.use({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2.75,
  colorScheme: 'dark',
  locale: 'ar',
});

const ROUTES = ['/', '/rates', '/quran', '/news', '/community'];

const launcher = (page: Page) => page.locator('[data-assistant-launcher]');
const sheet = (page: Page) => page.locator('[data-assistant-panel]');

async function openSheetWithKeyboard(page: Page): Promise<void> {
  await launcher(page).focus();
  await expect(launcher(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toBeVisible();
}

async function focusInsideSheet(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const active = document.activeElement;
    const content = document.querySelector('[data-assistant-panel]');
    return Boolean(active && content?.contains(active));
  });
}

for (const route of ROUTES) {
  test(`${route}: Escape closes the sheet and returns focus to the launcher`, async ({ page }) => {
    await page.goto(route);
    await openSheetWithKeyboard(page);

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();
    await expect(launcher(page)).toBeFocused();
  });
}

/**
 * The panel draws no close control since #2158 — the "new chat" link took the
 * header's end — so Escape (above) and the backdrop are the dismissal paths
 * that owe the opener its focus back.
 */
test('the backdrop click returns focus too', async ({ page }) => {
  await page.goto('/');

  await openSheetWithKeyboard(page);
  await expect(sheet(page).getByRole('button', { name: 'إغلاق' })).toHaveCount(0);

  await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 8, y: 8 } });
  await expect(sheet(page)).toBeHidden();
  await expect(launcher(page)).toBeFocused();
});

test('the sheet still opens inside itself and traps Tab while open', async ({ page }) => {
  await page.goto('/');
  await openSheetWithKeyboard(page);

  expect(await focusInsideSheet(page)).toBe(true);
  for (let press = 0; press < 6; press += 1) {
    await page.keyboard.press('Tab');
    expect(await focusInsideSheet(page)).toBe(true);
  }

  await page.keyboard.press('Escape');
  await expect(launcher(page)).toBeFocused();
});

test('the notes composer returns focus to its FAB', async ({ page }) => {
  await page.goto('/?tab=/notes');
  await expect(page.locator('[data-notes-ready="true"]')).toBeAttached();

  const fab = page.locator('#btn-new-note');
  await fab.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#composer-note-body')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('#composer-note-body')).toBeHidden();
  await expect(fab).toBeFocused();
});

/**
 * #1881 (WCAG 2.4.3): Radix restores the trigger on close, then the guard
 * entry that `useOverlayBack` drops schedules a same-URL traversal which blurs
 * it to `<body>`. These cases pin that focus is back on the opener after that
 * traversal — for every dismissal path, and for the state-driven dialogs that
 * have no Radix trigger of their own.
 */
const ACCOUNT = Boolean(process.env.E2E_TEST_EMAIL && process.env.E2E_TEST_PASSWORD);

async function onSkipLink(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (document.activeElement as HTMLElement | null)?.getAttribute('href') === '#main-content'
  );
}

async function returnsAfterClose(
  page: Page,
  trigger: Locator,
  dialog: Locator,
  dismiss: () => Promise<void>
): Promise<void> {
  await expect(dialog).toBeVisible();
  await dismiss();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  // The next Tab follows the trigger in the document; it never restarts at
  // the skip link the old bug dropped focus onto.
  await page.keyboard.press('Tab');
  expect(await onSkipLink(page)).toBe(false);
}

test.describe('account dialogs return focus past the guard traversal', () => {
  test('the guest sign-in prompt returns after Escape, cancel and backdrop', async ({ page }) => {
    await page.goto('/account');
    const row = page.getByRole('button', { name: 'الأعضاء المحظورون' });
    await expect(row).toBeVisible();
    const dialog = page.getByRole('dialog').filter({ hasText: 'سجِّل الدُّخول للمتابعة' });

    const open = async () => {
      await row.focus();
      await expect(row).toBeFocused();
      await page.keyboard.press('Enter');
    };

    await open();
    await returnsAfterClose(page, row, dialog, async () => {
      await page.keyboard.press('Escape');
    });

    await open();
    await returnsAfterClose(page, row, dialog, async () => {
      await dialog.getByRole('button', { name: 'إلغاء' }).click();
    });

    await open();
    await returnsAfterClose(page, row, dialog, async () => {
      await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 8, y: 8 } });
    });
  });

  test.describe('signed in', () => {
    test.skip(!ACCOUNT, 'needs E2E_TEST_EMAIL and E2E_TEST_PASSWORD');

    test.beforeEach(async ({ page, baseURL }) => {
      await signIn(page.context(), baseURL ?? 'http://localhost:3000');
      await page.goto('/account');
      await expect(page.getByRole('button', { name: 'تسجيل الخروج' })).toBeVisible();
    });

    test('the sign-out confirmation returns after Escape, cancel and backdrop', async ({
      page,
    }) => {
      const row = page.getByRole('button', { name: 'تسجيل الخروج' });
      const dialog = page
        .getByRole('dialog')
        .filter({ hasText: 'هل أنت متأكِّد أنَّك تريد تسجيل الخروج؟' });

      const open = async () => {
        await row.focus();
        await expect(row).toBeFocused();
        await page.keyboard.press('Enter');
      };

      await open();
      await returnsAfterClose(page, row, dialog, async () => {
        await page.keyboard.press('Escape');
      });

      await open();
      await returnsAfterClose(page, row, dialog, async () => {
        await dialog.getByRole('button', { name: 'إلغاء' }).click();
      });

      await open();
      await returnsAfterClose(page, row, dialog, async () => {
        await page.locator('[data-slot="dialog-overlay"]').click({ position: { x: 8, y: 8 } });
      });
    });

    test('the name editor returns after Escape and cancel', async ({ page }) => {
      const row = page.getByRole('button', { name: 'تعديل الاسم' });
      const dialog = page.getByRole('dialog').filter({ hasText: 'تعديل الاسم' });

      const open = async () => {
        await row.focus();
        await expect(row).toBeFocused();
        await page.keyboard.press('Enter');
      };

      await open();
      await returnsAfterClose(page, row, dialog, async () => {
        await page.keyboard.press('Escape');
      });

      await open();
      await returnsAfterClose(page, row, dialog, async () => {
        await dialog.getByRole('button', { name: 'إلغاء' }).click();
      });
    });
  });
});

test('the header app switcher still returns focus to its trigger', async ({ page }) => {
  await page.goto('/');
  const trigger = page.locator('[data-visual="chrome-services"]');
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  const sheet = page.locator('[data-visual="services-sheet"]');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(trigger).toBeFocused();
});
