import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * The bell's destination is the alerts feed alone (ADR-0244). Conversations left
 * it for the Chats destination at `/chats`, and the two `?tab=` addresses the
 * old split answered are temporary redirects. This spec runs signed out on
 * purpose — both pages answer a guest with a sign-in prompt, which is the state a
 * shared link lands in.
 */

test.describe('notification centre', () => {
  test('the bell is a link to the alerts page, not a panel trigger', async ({ page }) => {
    await page.goto('/');

    const bell = page.locator('a[aria-label^="الإشعارات"]').first();
    await expect(bell).toHaveAttribute('href', '/notifications');

    await bell.click();
    await page.waitForURL('**/notifications');
    await expect(page.getByRole('tablist')).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('a guest gets the sign-in prompt and no tab list', async ({ page }) => {
    await page.goto('/notifications');

    await expect(page.getByText('سجِّل الدُّخول لمتابعة إشعاراتك')).toBeVisible();
    await expect(page.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      /\/auth\/login\?redirect=%2Fnotifications/
    );
    await expect(page.getByRole('tablist')).toHaveCount(0);
  });

  test('the old ?tab= addresses redirect to their new homes', async ({ page }) => {
    await page.goto('/notifications?tab=alerts');
    await expect(page).toHaveURL(/\/notifications$/);

    await page.goto('/notifications?tab=chats');
    await expect(page).toHaveURL(/\/chats$/);
  });

  test('stays a page on a 320px phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/notifications');

    // The old surface became a bottom sheet at this width; a dialog here would be
    // the regression.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});

test.describe('the Chats destination', () => {
  test('a guest taps the bar and gets the sign-in prompt in place', async ({ page }) => {
    await page.goto('/');

    await page.getByRole('link', { name: /المحادثات/ }).click();
    await page.waitForURL('**/chats');

    await expect(page.getByText('سجِّل الدُّخول لمتابعة محادثاتك')).toBeVisible();
    await expect(page.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      /\/auth\/login\?redirect=%2Fchats/
    );
  });

  test('the bar lights Chats on the list and drops it inside a thread', async ({ page }) => {
    await page.goto('/chats');

    const chats = page.getByRole('navigation', { name: 'التَّنقُّل السُّفليّ' }).getByRole('link', {
      name: /المحادثات/,
    });
    await expect(chats).toHaveAttribute('aria-current', 'page');

    await page.goto('/chats/new');
    await expect(page.getByRole('navigation', { name: 'التَّنقُّل السُّفليّ' })).toHaveCount(0);
  });
});

/**
 * The signed-in shape after #1860 and ADR-0234's 2026-12-11 amendment: the Chats
 * list keeps the assistant and the member's threads, and the picker is a page
 * behind one door rather than a search panel above the rows. The FAB opens
 * `/chats/start`, where both lists live, so the tab itself still carries no
 * member search and no inline picker. The guest cases above cannot reach this
 * shape: a guest gets the sign-in prompt instead of the list, so both contracts
 * here are gated on the fixture account.
 */
test.describe('the Chats destination, signed in', () => {
  test.use({ viewport: { width: 393, height: 852 }, colorScheme: 'dark', locale: 'ar' });

  test.beforeEach(async ({ context, baseURL }) => {
    test.skip(
      !process.env.E2E_TEST_EMAIL || !process.env.E2E_TEST_PASSWORD,
      'E2E_TEST_EMAIL and E2E_TEST_PASSWORD are the fixture account'
    );
    await signIn(context, baseURL!);
  });

  test('the list carries no search, and its create action is a door to the picker', async ({
    page,
  }) => {
    await page.goto('/chats');

    await expect(page.getByRole('main')).toBeVisible();
    // The only create control is the floating door; the search lives with the
    // lists it filters, on `/chats/start`.
    await expect(page.getByRole('link', { name: 'محادثة جديدة' })).toHaveAttribute(
      'href',
      '/chats/start'
    );
    await expect(page.locator('input[name="chat-member-search"]')).toHaveCount(0);
    await expect(page.locator('[id="chats-new-conversation-panel"]')).toHaveCount(0);
  });

  test('the bell no longer stands for conversations', async ({ page }) => {
    await page.goto('/chats');
    const bar = page.getByRole('navigation', { name: 'التَّنقُّل السُّفليّ' });

    await expect(bar.getByRole('link', { name: /المحادثات/ })).toBeVisible();
    await page.goto('/notifications');
    await expect(page.getByRole('tablist')).toHaveCount(0);
  });

  test("a member profile offers «راسلني» and lands on that member's chat", async ({ page }) => {
    await page.goto('/community');
    const rail = page.getByRole('region', { name: 'أعضاء المجتمع' });
    const other = rail
      .getByRole('listitem')
      .filter({ hasNotText: 'أنت' })
      .getByRole('link')
      .first();
    const href = await other.getAttribute('href');
    test.skip(!href?.startsWith('/u/'), 'no other member is listed (run e2e/setup-test-user.ts)');

    // Click through rather than `goto`: the profile is a link the member can
    // follow, and a dev-server reload would abort a full navigation here.
    await other.click();
    const cta = page.getByRole('link', { name: 'راسلني' });
    await expect(cta).toBeVisible();
    const handle = href!.slice('/u/'.length);
    await expect(cta).toHaveAttribute('href', `/chats/new?to=${handle}`);

    await cta.click();
    await expect(page).toHaveURL(
      (url) => url.pathname === '/chats/new' && url.searchParams.get('to') === handle
    );
  });
});
