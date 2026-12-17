import { test, expect, type Locator, type Page } from '@playwright/test';

import { signIn } from './sign-in';

/**
 * The account-scoped list's first paint, as a property rather than a per-page
 * test (#2139).
 *
 * Every surface below is a list that belongs to a member, and every one of them
 * can be drawn in five states: the session's wait, the guest prompt, the read's
 * failure, its empty answer, and its rows. The two wrong first paints are the
 * expensive ones — telling a signed-in member they are signed out while the
 * session resolves, and telling them their list is empty while the read that
 * could fill it is still out. Both were measured on `/notifications` before the
 * one order landed (audit ui-ux, run 46864468991).
 *
 * So the surface is a **row**, not a spec: adding a list that belongs to the
 * member adds a row, and the same two measurements hold it. A row names the read
 * that fills the list, the frames that must not appear before it answers, the
 * sentence the wait announces (which must appear, so a blank page cannot pass by
 * omission), and the document's own wait marker.
 */
interface AccountSurface {
  name: string;
  path: string;
  /** The read whose answer fills the list; the badge's count read is not it. */
  read: (pathname: string) => boolean;
  /** The signed-out frame. */
  guest: string;
  /** The "nothing here" frame, where the surface draws one. */
  empty?: string;
  /** The sentence the wait announces. */
  loading: string;
  /** The rows' own frame, where the surface names it. */
  rows?: string;
  /** What the account-blind document draws in place of the message. */
  documentWait: string;
}

const LOADING_SENTENCE = 'جاري التَّحميل...';

const SURFACES: AccountSurface[] = [
  {
    name: 'notifications',
    path: '/notifications',
    read: (pathname) => pathname === '/api/notifications',
    guest: 'notifications-guest',
    empty: 'notifications-empty',
    loading: LOADING_SENTENCE,
    rows: 'notifications-list',
    documentWait: 'data-visual="notifications-loading"',
  },
  {
    name: 'chats',
    path: '/chats',
    read: (pathname) => pathname === '/api/chats',
    guest: 'chats-guest',
    loading: LOADING_SENTENCE,
    documentWait: 'data-local-store-skeleton=""',
  },
  // The account area's lists (#2619): every one takes its face from the same
  // seam, so each adds only its read, its own named frames and the wait.
  {
    name: 'account',
    path: '/account',
    read: (pathname) => pathname === '/api/me/usage',
    guest: 'account-guest',
    loading: 'جاري تحميل الاشتراك والاستهلاك',
    documentWait: 'data-visual="account-loading"',
  },
  {
    name: 'account-blocked',
    path: '/account/blocked',
    read: (pathname) => pathname === '/api/chats/blocks',
    guest: 'blocked-signed-out',
    empty: 'blocked-empty',
    loading: 'جاري التَّحميل...',
    documentWait: 'data-visual="blocked-loading"',
  },
  {
    name: 'account-memory',
    path: '/account/memory',
    read: (pathname) => pathname === '/api/account/memory',
    guest: 'memory-signed-out',
    empty: 'memory-empty',
    loading: 'جاري التحميل...',
    documentWait: 'data-visual="memory-loading"',
  },
  {
    name: 'account-connected-apps',
    path: '/account/connected-apps',
    read: (pathname) => pathname === '/api/me/mcp/connected-apps',
    guest: 'connected-cta',
    empty: 'connected-empty',
    loading: 'جاري التَّحميل...',
    documentWait: 'data-visual="connected-loading"',
  },
  {
    name: 'account-submissions',
    path: '/account/submissions',
    read: (pathname) => pathname === '/api/me/project-requests',
    guest: 'submissions-guest',
    empty: 'submissions-empty',
    loading: 'جاري تحميل طلباتك',
    documentWait: 'data-visual="submissions-loading"',
  },
  {
    name: 'account-news-preferences',
    path: '/account/news',
    read: (pathname) => pathname === '/api/me/news-sources',
    guest: 'news-preferences-guest',
    loading: 'جاري تحميل المصادر',
    documentWait: 'data-visual="news-preferences-loading"',
  },
  {
    name: 'account-news-private-sources',
    path: '/account/news',
    read: (pathname) => pathname === '/api/me/news-private-sources',
    guest: 'news-preferences-guest',
    empty: 'private-empty',
    loading: 'جاري تحميل مصادرك',
    documentWait: 'data-visual="private-loading"',
  },
  {
    name: 'account-links',
    path: '/account/links',
    read: (pathname) => pathname === '/linksnap/api/links/sync',
    guest: 'links-guest',
    empty: 'links-empty',
    loading: 'جاري تحميل المحتوى',
    documentWait: 'data-local-store-skeleton="true"',
  },
  {
    name: 'account-plan',
    path: '/account/plan',
    read: (pathname) => pathname === '/api/me/plan',
    guest: 'plan-card',
    loading: 'جاري تحميل الاشتراك',
    documentWait: 'data-visual="plan-loading"',
  },
];

/** Every 100 ms, which is the interval the finding was measured at. */
const SAMPLE_MS = 100;
const WAIT_MS = 2500;

const frameOf = (page: Page, name: string): Locator => page.locator(`[data-visual="${name}"]`);

/** Which of the surface's named frames are on screen right now. */
async function framesOnScreen(page: Page, surface: AccountSurface): Promise<string[]> {
  const names = [surface.guest, surface.empty, surface.rows].filter((name): name is string =>
    Boolean(name)
  );
  return page.evaluate(
    (candidates) =>
      candidates.filter((name) => document.querySelector(`[data-visual="${name}"]`) !== null),
    names
  );
}

async function waitIsOnScreen(page: Page, surface: AccountSurface): Promise<boolean> {
  return page
    .getByLabel(surface.loading)
    .first()
    .isVisible()
    .catch(() => false);
}

/** Holds the list's read until the returned release is called. */
async function holdRead(page: Page, surface: AccountSurface, answer?: unknown) {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;

  await page.route(
    (url) => surface.read(url.pathname),
    async (route) => {
      requested = true;
      await held;
      if (answer === undefined) return route.continue();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(answer),
      });
    }
  );

  return {
    release: () => release(),
    wasRequested: () => requested,
  };
}

test.describe('an account-scoped list never guesses before its read answers', () => {
  for (const surface of SURFACES) {
    test(`${surface.name}: a signed-in open draws the wait, never the guest or empty frame`, async ({
      page,
      baseURL,
    }) => {
      await signIn(page.context(), baseURL!);
      const read = await holdRead(page, surface);
      await page.goto(surface.path, { waitUntil: 'commit' });

      // The window starts when the read is genuinely out, so the absences below
      // are about the wait and not about a page that had not asked yet.
      await expect.poll(read.wasRequested, { timeout: 30_000 }).toBe(true);

      const start = Date.now();
      const seen = new Set<string>();
      let sawWait = false;
      while (Date.now() - start < WAIT_MS) {
        for (const frame of await framesOnScreen(page, surface)) seen.add(frame);
        sawWait = (await waitIsOnScreen(page, surface)) || sawWait;
        await page.waitForTimeout(SAMPLE_MS);
      }

      expect(sawWait, 'the wait is on screen, so the absences are not a blank page').toBe(true);
      expect([...seen]).not.toContain(surface.guest);
      if (surface.empty) expect([...seen]).not.toContain(surface.empty);

      // The answer is what draws the rows; until it lands the wait stands.
      read.release();
      if (surface.rows) {
        await expect(frameOf(page, surface.rows)).toBeVisible({ timeout: 30_000 });
      } else {
        await expect(page.getByLabel(surface.loading).first()).toHaveCount(0, { timeout: 30_000 });
        await expect(frameOf(page, surface.guest)).toHaveCount(0);
      }
    });
  }

  test('notifications: an empty answer draws the empty frame only once it lands', async ({
    page,
    baseURL,
  }) => {
    await signIn(page.context(), baseURL!);
    const read = await holdRead(page, SURFACES[0]!, { notifications: [] });
    await page.goto(SURFACES[0]!.path, { waitUntil: 'commit' });
    await expect.poll(read.wasRequested, { timeout: 30_000 }).toBe(true);

    const start = Date.now();
    while (Date.now() - start < WAIT_MS) {
      const frames = await framesOnScreen(page, SURFACES[0]!);
      expect(frames).not.toContain('notifications-empty');
      expect(frames).not.toContain('notifications-guest');
      await page.waitForTimeout(SAMPLE_MS);
    }

    read.release();
    await expect(frameOf(page, 'notifications-empty')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('the account-blind document is the wait', () => {
  for (const surface of SURFACES) {
    test(`${surface.name}: the document carries the wait, never the guest frame`, async ({
      request,
    }) => {
      const response = await request.get(surface.path);
      expect(response.ok()).toBe(true);
      const document = await response.text();

      expect(document).toContain(surface.documentWait);
      expect(document).not.toContain(`data-visual="${surface.guest}"`);
    });
  }
});
