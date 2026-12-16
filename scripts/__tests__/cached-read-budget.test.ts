import { describe, expect, it } from 'vitest';

import {
  ceilingForSurface,
  evaluateCachedRevisit,
  formatCachedReport,
  percentile,
  type CachedReadBudget,
  type CachedSurface,
} from '../cached-read-budget';

/**
 * The cached-revisit budget's decisions (#2406), without a browser.
 *
 * The spec in `e2e/cached-revisit.spec.ts` measures; the rules about the p95 and
 * a reappearing skeleton live here, so a pull request can prove them in a unit
 * run without a production build, Slow 3G throttling or the test account.
 */

const surface = (overrides: Partial<CachedSurface> = {}): CachedSurface => ({
  id: 'notifications',
  path: '/notifications',
  auth: true,
  content: '[data-visual="notifications-list"]',
  skeleton: '[data-visual="notifications-loading"]',
  ...overrides,
});

const budget: CachedReadBudget = {
  version: 1,
  runs: 5,
  percentile: 95,
  targetP95Ms: 100,
  ceilingMs: 250,
  surfaces: [surface()],
};

describe('percentile', () => {
  it('takes the nearest rank and handles no samples', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([30, 10, 20], 50)).toBe(20);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(50);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe('evaluateCachedRevisit', () => {
  it('passes a cached revisit whose p95 is under the ceiling with no skeleton', () => {
    expect(
      evaluateCachedRevisit({
        budget,
        surface: surface(),
        measurement: { samples: [24, 30, 38, 42, 55], skeletonSeen: false },
      })
    ).toEqual([]);
  });

  it('fails a p95 over the ceiling', () => {
    const violations = evaluateCachedRevisit({
      budget,
      surface: surface(),
      measurement: { samples: [30, 40, 50, 260, 280], skeletonSeen: false },
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('over the 250 ms ceiling');
  });

  it('fails when a loading skeleton reappeared even if the paint was fast', () => {
    const violations = evaluateCachedRevisit({
      budget,
      surface: surface(),
      measurement: { samples: [10, 12, 14, 16, 18], skeletonSeen: true },
    });
    expect(violations.some((violation) => violation.includes('skeleton appeared'))).toBe(true);
  });

  it('fails a surface with no samples rather than skipping it', () => {
    const violations = evaluateCachedRevisit({
      budget,
      surface: surface(),
      measurement: { samples: [], skeletonSeen: false },
    });
    expect(violations.some((violation) => violation.includes('no cached revisit samples'))).toBe(
      true
    );
  });

  it('honours a per-surface ceiling override', () => {
    const heavier = surface({ id: 'home', ceilingMs: 400 });
    expect(ceilingForSurface(budget, heavier)).toBe(400);
    expect(
      evaluateCachedRevisit({
        budget,
        surface: heavier,
        measurement: { samples: [300, 310, 320, 330, 340], skeletonSeen: false },
      })
    ).toEqual([]);
  });
});

describe('formatCachedReport', () => {
  it('prints one row per budgeted surface, including missing ones', () => {
    const lines = formatCachedReport({
      budget: {
        ...budget,
        surfaces: [surface(), surface({ id: 'account-plan', path: '/account/plan' })],
      },
      measurements: {
        notifications: { samples: [20, 30, 40, 50, 60], skeletonSeen: false },
      },
    });
    expect(lines[0]).toContain('p95');
    expect(lines[1]).toContain('notifications');
    expect(lines[1]).toContain('60 ms');
    expect(lines[1]).toContain('none');
    expect(lines[2]).toContain('account-plan');
    expect(lines[2]).toContain('—');
  });
});
