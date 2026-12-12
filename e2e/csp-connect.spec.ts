import { expect, test, type Page } from '@playwright/test';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

/** The Realtime origin the tab opens — the same variable `client.ts` reads. */
const REALTIME_ORIGIN = SUPABASE_URL ? SUPABASE_URL.replace(/^http/, 'ws') : '';

/**
 * The document's `connect-src` had a bare `wss:` until #2391, so a socket to a
 * host named nowhere in the policy still opened. This is the measurement the
 * unit test cannot make: Chromium refuses the socket itself, and says so.
 */
test.describe('connect-src', () => {
  test('refuses a socket to a host the policy does not name', async ({ page }) => {
    await page.goto('/');
    const blocked = await openSocketAndWatch(page, 'wss://csp-probe.invalid/socket');
    expect(blocked, 'a wss socket to an unnamed host opened with no violation').toBe(
      'wss://csp-probe.invalid'
    );
  });

  test('allows the project Realtime origin', async ({ page }) => {
    test.skip(!REALTIME_ORIGIN, 'NEXT_PUBLIC_SUPABASE_URL is unset');
    await page.goto('/');
    const blocked = await openSocketAndWatch(
      page,
      `${REALTIME_ORIGIN}/realtime/v1/websocket?vsn=1.0.0`
    );
    // An unreachable host fails the handshake; it must not be the policy that
    // refused it, or the member's chat never connects.
    expect(blocked, `${REALTIME_ORIGIN} was refused by connect-src`).toBeNull();
  });
});

/** Opens `url` as a WebSocket and reports the origin `connect-src` blocked, if any. */
async function openSocketAndWatch(page: Page, url: string): Promise<string | null> {
  return page.evaluate(async (href) => {
    const wanted = new URL(href).origin;

    const violation = new Promise<string | null>((resolve) => {
      const onViolation = (event: SecurityPolicyViolationEvent) => {
        if (event.violatedDirective !== 'connect-src') return;
        let blocked: string;
        try {
          blocked = new URL(event.blockedURI).origin;
        } catch {
          return;
        }
        if (blocked !== wanted) return;
        document.removeEventListener('securitypolicyviolation', onViolation);
        resolve(blocked);
      };
      document.addEventListener('securitypolicyviolation', onViolation);
      window.setTimeout(() => {
        document.removeEventListener('securitypolicyviolation', onViolation);
        resolve(null);
      }, 2_000);
    });

    try {
      const socket = new WebSocket(href);
      socket.addEventListener('error', () => undefined);
      // A socket the policy allows is closed rather than left on the tab.
      window.setTimeout(() => socket.close(), 1_000);
    } catch {
      // A refused URL throws before a socket exists; the violation is the signal.
    }

    return violation;
  }, url);
}
