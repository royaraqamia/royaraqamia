import { test, expect, type Route } from '@playwright/test';

import { SYNC_PILL_COPY } from '../frontend/ui/shared/sync-status-pill-copy';
import { NOTES_LIST_COPY } from '../frontend/ui/notes/notes-list-copy';

/**
 * #2523: the notes surface paints its empty invitation and no refresh notice
 * when its pull fails and the device store is empty.
 *
 * A member whose device store is empty — a new phone, a reinstall, cleared
 * storage — reaches that screen whenever `/notes/api/sync` fails. The pill
 * already knows how to say the pull failed and retry it; the page has to hand
 * the hook's pair to it, and the empty invitation may not stand in for an
 * account that was never read.
 *
 * The session is a synthetic cookie the browser client can decode; no server
 * call is authenticated and `/notes/api/sync` is answered by the spec itself,
 * so the spec needs no live account and its store starts empty every run.
 */
const SURFACES = [
  { name: 'page', path: '/notes' },
  { name: 'door', path: '/?tab=/notes' },
] as const;

const FIXTURE_NOTE = {
  id: '01900000-0000-7000-8000-0000000002523',
  clientId: '01900000-0000-7000-8000-0000000002523',
  body: 'ملاحظة محفوظة على الجهاز',
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
  deletedAt: null,
};

/** A well-formed Supabase session cookie for a throwaway account id. */
function sessionCookie(baseURL: string) {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://ievboaylytxgtijconak.supabase.co';
  const ref = new URL(supabaseUrl).hostname.split('.')[0] ?? 'ievboaylytxgtijconak';
  const session = {
    access_token: 'notes-refresh-access-token',
    refresh_token: 'notes-refresh-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: '01900000-0000-7000-8000-000000002523',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'notes-refresh@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-12-14T00:00:00.000Z',
    },
  };
  return {
    name: `sb-${ref}-auth-token`,
    value: `base64-${Buffer.from(JSON.stringify(session)).toString('base64')}`,
    url: baseURL,
  };
}

test.describe('a failed Notes pull', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2.75,
    colorScheme: 'dark',
    locale: 'ar',
    serviceWorkers: 'block',
  });

  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([sessionCookie(baseURL!)]);
  });

  test('draws the refresh notice and hides the empty invitation on both doors', async ({
    context,
    baseURL,
  }) => {
    const requests: string[] = [];

    await context.route('**/notes/api/sync*', async (route) => {
      requests.push(route.request().url());
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' });
    });

    for (const surface of SURFACES) {
      requests.length = 0;
      const page = await context.newPage();
      await page.goto(`${baseURL}${surface.path}`);
      await expect(page.locator('[data-notes-ready="true"]')).toBeAttached();

      const notice = page.locator('[data-sync-status="refresh-failed"]');
      await expect(notice, `${surface.name} shows the refresh notice`).toHaveCount(1);
      await expect(notice, `${surface.name} notice is visible`).toBeVisible();
      await expect(notice, `${surface.name} notice is the shared sentence`).toHaveText(
        SYNC_PILL_COPY.refreshFailed
      );

      // The device is empty and the pull never answered, so the account may
      // hold notes: the empty invitation cannot claim it does not.
      await expect(page.locator('[data-visual="notes-empty"]')).toHaveCount(0);
      await expect(page.getByText(NOTES_LIST_COPY.emptyTitle)).toHaveCount(0);

      const before = requests.length;
      expect(before, `${surface.name} pulled on open`).toBeGreaterThan(0);
      await notice.click();
      await expect
        .poll(() => requests.length, { message: `${surface.name} retry pulls again` })
        .toBeGreaterThan(before);

      await page.close();
    }
  });

  test('keeps rows on the device while the pull fails and shows the notice', async ({
    context,
    baseURL,
  }) => {
    let served = false;

    await context.route('**/notes/api/sync*', async (route: Route) => {
      if (!served) {
        served = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ notes: [FIXTURE_NOTE], cursor: 'cursor-1' }),
        });
        return;
      }
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' });
    });

    const page = await context.newPage();
    await page.goto(`${baseURL}/?tab=/notes`);
    await expect(page.locator('[data-notes-ready="true"]')).toBeAttached();
    await expect(page.getByRole('button', { name: FIXTURE_NOTE.body })).toBeVisible();

    // Reload with the pull failing: the row was already pulled onto the
    // device, so it stays — with the notice saying the list may be stale.
    await page.reload();
    await expect(page.locator('[data-notes-ready="true"]')).toBeAttached();
    await expect(page.getByRole('button', { name: FIXTURE_NOTE.body })).toBeVisible();
    await expect(page.locator('[data-sync-status="refresh-failed"]')).toBeVisible();
  });
});
