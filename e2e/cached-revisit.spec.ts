import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { test, expect, type BrowserContext, type Page } from '@playwright/test';

import {
  evaluateCachedRevisit,
  formatCachedReport,
  percentile,
  type CachedReadBudget,
  type CachedRevisitMeasurement,
  type CachedSurface,
} from '../scripts/cached-read-budget';
import { signIn } from './sign-in';

/**
 * Device-first revisit guard (#2406, ADR-0268).
 *
 * The program's rule is "a skeleton is only for no copy at all". This spec proves
 * it on the surfaces the read cache migrated: visit the surface, leave it,
 * throttle the connection to Slow 3G, tap back and assert two things at once:
 *
 * - the cached content is on screen and no loading skeleton appeared in any
 *   frame between the tap and the paint;
 * - `tap -> cached content` stays inside `perf/cached-read-budget.json`'s p95
 *   budget. On Slow 3G a network read cannot meet the ceiling, so a lost
 *   memory/snapshot tier, a dropped route cache or an idle skeleton fails here.
 *
 * The guest and signed-in cases use the existing fixture conventions: guest
 * rows need no account, signed-in rows use `E2E_TEST_EMAIL` /
 * `E2E_TEST_PASSWORD` and skip when the secrets are absent.
 *
 * Gated behind CACHED_REVISIT_E2E=1 so a local unit run does not start a server
 * for a Slow-3G browser pass:
 *   CACHED_REVISIT_E2E=1 npx playwright test e2e/cached-revisit.spec.ts
 */

const ENABLED = process.env.CACHED_REVISIT_E2E === '1';
const ACCOUNT = Boolean(process.env.E2E_TEST_EMAIL && process.env.E2E_TEST_PASSWORD);
const OUT = process.env.CACHED_REVISIT_OUT ?? 'node_modules/.playwright/cached-revisit.json';

const ROOT = process.cwd();
const budget = JSON.parse(
  readFileSync(join(ROOT, 'perf', 'cached-read-budget.json'), 'utf8')
) as CachedReadBudget;

interface FlowStep {
  selector: string;
  path: string;
}

interface SurfaceFlow {
  /** Optional first-visit journey before the surface itself is reached. */
  first?: {
    path: string;
    waitFor: string;
    click?: FlowStep;
  };
  /** The in-document gesture that leaves the surface. */
  leave: FlowStep;
  /** Steps on the leave page before Slow 3G is switched on (chunk warm-up). */
  beforeThrottle?: Array<{ selector: string; waitFor: string }>;
  /** The tap that returns to the surface from the leave page. */
  enter: FlowStep;
}

const HOME_TAB = '[data-visual="chrome-tab-home"]';
const ACCOUNT_TAB = '[data-visual="chrome-tab-account"]';
const BACK_CONTROL = '[data-secondary-header] button';

const FLOWS: Record<string, SurfaceFlow> = {
  home: {
    leave: { selector: ACCOUNT_TAB, path: '/account' },
    enter: { selector: HOME_TAB, path: '/' },
  },
  chats: {
    leave: { selector: HOME_TAB, path: '/' },
    enter: { selector: '[data-visual="chrome-tab-chats"]', path: '/chats' },
  },
  community: {
    leave: { selector: HOME_TAB, path: '/' },
    enter: { selector: '[data-visual="chrome-tab-community"]', path: '/community' },
  },
  account: {
    leave: { selector: HOME_TAB, path: '/' },
    enter: { selector: ACCOUNT_TAB, path: '/account' },
  },
  notifications: {
    leave: { selector: BACK_CONTROL, path: '/' },
    enter: { selector: '[data-visual="chrome-bell"]', path: '/notifications' },
  },
  assistant: {
    leave: { selector: BACK_CONTROL, path: '/' },
    beforeThrottle: [
      {
        selector: '[data-assistant-launcher]',
        waitFor: '[data-assistant-panel] a[href="/assistant"]',
      },
    ],
    enter: { selector: '[data-assistant-panel] a[href="/assistant"]', path: '/assistant' },
  },
  'account-memory': {
    first: {
      path: '/assistant',
      waitFor: '[data-visual="assistant-avatar"]',
      click: { selector: 'a[href="/account/memory"]', path: '/account/memory' },
    },
    leave: { selector: BACK_CONTROL, path: '/assistant' },
    enter: { selector: 'a[href="/account/memory"]', path: '/account/memory' },
  },
  'account-plan': {
    leave: { selector: BACK_CONTROL, path: '/account' },
    enter: { selector: 'a[href="/account/plan"]', path: '/account/plan' },
  },
  'account-blocked': {
    leave: { selector: BACK_CONTROL, path: '/account' },
    enter: { selector: 'a[href="/account/blocked"]', path: '/account/blocked' },
  },
  'guest-home': {
    leave: { selector: ACCOUNT_TAB, path: '/account' },
    enter: { selector: HOME_TAB, path: '/' },
  },
  'guest-notifications': {
    leave: { selector: BACK_CONTROL, path: '/' },
    enter: { selector: '[data-visual="chrome-bell"]', path: '/notifications' },
  },
};

test.skip(!ENABLED, 'requires CACHED_REVISIT_E2E=1 (Slow-3G browser pass)');

let storageState: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;

test.beforeAll(async ({ browser, baseURL }) => {
  if (!ENABLED || !ACCOUNT) return;
  const context = await browser.newContext();
  await signIn(context, baseURL!);
  storageState = await context.storageState();
  await context.close();
});

const collected: Record<string, CachedRevisitMeasurement> = {};

test.afterAll(async () => {
  if (!ENABLED || !OUT) return;
  const report = formatCachedReport({ budget, measurements: collected });
  const violations = budget.surfaces.flatMap((surface) => {
    const measurement = collected[surface.id];
    if (!measurement) return [];
    return evaluateCachedRevisit({ budget, surface, measurement });
  });
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(
    OUT,
    `${JSON.stringify(
      {
        version: 1,
        recorded: new Date().toISOString().slice(0, 10),
        budget,
        measurements: collected,
        report,
        violations,
      },
      null,
      2
    )}\n`,
    'utf8'
  );
});

function normalized(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

async function waitPath(page: Page, path: string): Promise<void> {
  await page.waitForFunction(
    (expected) => {
      const clean = location.pathname.replace(/\/+$/, '') || '/';
      return clean === expected;
    },
    normalized(path),
    { timeout: 30_000 }
  );
}

/**
 * Taps a control through its DOM click event. Next's links and buttons react to
 * the same bubbling click the browser sends; dispatching it keeps the guard
 * independent of a dev overlay (which has no place in the production job) and of
 * pointer hit-testing flakiness in a headless runner.
 */
async function tap(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector).first();
  await expect(target).toBeVisible({ timeout: 15_000 });
  await target.dispatchEvent('click');
}

async function slow3g(page: Page, enabled: boolean): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  if (enabled) {
    // Chrome DevTools' Slow 3G preset: 500 kbps down/up and 400 ms RTT. A
    // cached read must meet the budget despite it, so no network round trip can
    // hide inside the number.
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 400,
      downloadThroughput: (500 * 1024) / 8,
      uploadThroughput: (500 * 1024) / 8,
      connectionType: 'cellular3g',
    });
  } else {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }
  await cdp.detach();
}

async function installProbe(page: Page, surface: CachedSurface, expectedPath: string) {
  await page.evaluate(
    ({ selector, skeleton, path }) => {
      const state = {
        start: null as number | null,
        done: null as number | null,
        skeletonSeen: false,
      };
      (window as unknown as { __cachedRevisit?: typeof state }).__cachedRevisit = state;

      const clean = (value: string) => value.replace(/\/+$/, '') || '/';
      const target = clean(path);
      const onPath = () => clean(location.pathname) === target;
      const hasContent = () => document.querySelector(selector) !== null;
      const hasSkeleton = () => document.querySelector(skeleton) !== null;

      let stopped = false;
      const checkSkeleton = () => {
        if (state.start !== null && state.done === null && hasSkeleton()) state.skeletonSeen = true;
      };
      const observer = new MutationObserver(checkSkeleton);
      observer.observe(document.documentElement, { childList: true, subtree: true });

      // Window capture runs before NavHistoryTracker's document capture, which
      // stops a "back to the entry behind" tab click before Next sees it. The tap
      // is still the start of the revisit even when the navigation is a back.
      window.addEventListener(
        'click',
        () => {
          if (state.start !== null) return;
          state.start = performance.now();
          checkSkeleton();
        },
        { capture: true, once: true }
      );

      let candidate = false;
      const settle = () => {
        if (state.done !== null || stopped || state.start === null) return;
        checkSkeleton();
        if (!onPath() || !hasContent()) {
          candidate = false;
          return;
        }
        if (candidate) return;
        candidate = true;
        // Wait one frame so the committed content is the frame the user saw.
        requestAnimationFrame(() => {
          if (stopped || state.done !== null) return;
          checkSkeleton();
          if (!onPath() || !hasContent()) {
            candidate = false;
            return;
          }
          state.done = Math.round((performance.now() - state.start!) * 10) / 10;
          stopped = true;
          observer.disconnect();
        });
      };

      const tick = () => {
        if (stopped) return;
        settle();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    { selector: surface.content, skeleton: surface.skeleton, path: expectedPath }
  );
}

async function measureSurface(
  context: BrowserContext,
  baseURL: string,
  surface: CachedSurface,
  flow: SurfaceFlow
): Promise<CachedRevisitMeasurement> {
  const page = await context.newPage();
  const samples: number[] = [];
  let skeletonSeen = false;

  try {
    const startPath = flow.first?.path ?? surface.path;
    await page.goto(`${baseURL}${startPath}`, { waitUntil: 'domcontentloaded' });
    if (flow.first) {
      await expect(page.locator(flow.first.waitFor).first()).toBeVisible({ timeout: 30_000 });
      if (flow.first.click) {
        await tap(page, flow.first.click.selector);
        await waitPath(page, flow.first.click.path);
      }
    }
    await waitPath(page, surface.path);
    await expect(page.locator(surface.content).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(surface.skeleton)).toHaveCount(0);

    for (let run = 0; run < budget.runs; run += 1) {
      if (run > 0) await slow3g(page, false);
      await tap(page, flow.leave.selector);
      await waitPath(page, flow.leave.path);

      for (const prep of flow.beforeThrottle ?? []) {
        await tap(page, prep.selector);
        await expect(page.locator(prep.waitFor).first()).toBeVisible({ timeout: 30_000 });
      }

      await slow3g(page, true);
      await installProbe(page, surface, flow.enter.path);
      await tap(page, flow.enter.selector);

      await page.waitForFunction(
        () => {
          const state = (window as unknown as { __cachedRevisit?: { done: number | null } })
            .__cachedRevisit;
          return state !== undefined && state.done !== null;
        },
        null,
        { timeout: 30_000 }
      );
      const result = await page.evaluate(() => {
        return (
          window as unknown as {
            __cachedRevisit: { start: number | null; done: number | null; skeletonSeen: boolean };
          }
        ).__cachedRevisit;
      });
      if (result.done === null || result.start === null) {
        throw new Error(`${surface.id}: the revisit never recorded a content paint`);
      }
      samples.push(Math.round(result.done));
      if (result.skeletonSeen) skeletonSeen = true;

      await waitPath(page, flow.enter.path);
      await expect(page.locator(surface.content).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(surface.skeleton)).toHaveCount(0);
    }
  } finally {
    await page.close();
  }

  return { samples, skeletonSeen };
}

for (const surface of budget.surfaces) {
  test(`${surface.id}: a Slow-3G revisit paints cached content with no skeleton`, async ({
    browser,
    baseURL,
  }) => {
    test.skip(surface.auth && !ACCOUNT, 'needs E2E_TEST_EMAIL and E2E_TEST_PASSWORD');
    const flow = FLOWS[surface.id];
    if (!flow) throw new Error(`no revisit flow is declared for budget row "${surface.id}"`);
    test.setTimeout(240_000);

    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 393, height: 852 },
      locale: 'ar',
      ...(surface.auth && storageState ? { storageState } : {}),
    });
    if (surface.id === 'guest-home') {
      await context.addInitScript(() => {
        try {
          window.localStorage.setItem('royaraqamia:home-services:v1', JSON.stringify(['/quran']));
        } catch {
          // Storage disabled in a constrained context: the empty state still
          // paints and the skeleton guard still holds.
        }
      });
    }

    try {
      const measurement = await measureSurface(context, baseURL!, surface, flow);
      collected[surface.id] = measurement;
      const p95 = percentile(measurement.samples, budget.percentile);
      test.info().annotations.push({
        type: 'cached-revisit',
        description: `${surface.id}: p${budget.percentile} ${p95 ?? '—'} ms, skeleton ${measurement.skeletonSeen ? 'seen' : 'absent'}`,
      });
      const violations = evaluateCachedRevisit({ budget, surface, measurement });
      expect(violations, violations.join('\n')).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
