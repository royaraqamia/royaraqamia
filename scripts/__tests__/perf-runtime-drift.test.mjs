import { describe, it, expect } from 'vitest';

import { summarizeRuntimeDrift, formatRuntimeMarkdown } from '../perf-runtime-drift.mjs';

const KB = 1024;
const artifact = {
  default: { ceiling: 20 },
  routes: {
    '/heavy': { ceiling: 30 },
    '/shaped/[id]': { ceiling: 25 },
  },
};
const surfaces = { weightSamples: { '/shaped/[id]': '/shaped' } };

const result = (route, afterLoad, returning = null) => ({
  route,
  summary: { afterLoadJs: afterLoad * KB },
  returning: returning === null ? null : { summary: { afterLoadJs: returning * KB } },
});

describe('summarizeRuntimeDrift', () => {
  it('prices the heavier of the cold and returning columns against the route ceiling', () => {
    const summary = summarizeRuntimeDrift(
      { routes: [result('/heavy', 12, 28), result('/other', 10)] },
      artifact,
      surfaces.weightSamples
    );
    expect(summary.rows[0]).toMatchObject({
      route: '/heavy',
      coldKb: 12,
      returningKb: 28,
      actualKb: 28,
      ceiling: 30,
      headroomKb: 2,
      over: false,
    });
    expect(summary.ok).toBe(true);
  });

  it('reports a breach and an unpriced route as drift without throwing', () => {
    const summary = summarizeRuntimeDrift(
      {
        routes: [result('/heavy', 31)],
        failures: [{ route: '/gone', message: 'no script responses observed' }],
      },
      artifact,
      surfaces.weightSamples
    );
    expect(summary.drift).toEqual(['/gone', '/heavy']);
    expect(summary.ok).toBe(false);
    expect(summary.rows[0].error).toBe('no script responses observed');
  });

  it('uses the ceiling of the document a pattern sample serves', () => {
    const summary = summarizeRuntimeDrift(
      { routes: [result('/shaped', 24)] },
      artifact,
      surfaces.weightSamples
    );
    expect(summary.rows[0].ceiling).toBe(25);
    expect(summary.ok).toBe(true);
  });
});

describe('formatRuntimeMarkdown', () => {
  it('escapes an origin error so it cannot break the alert table', () => {
    const markdown = formatRuntimeMarkdown(
      summarizeRuntimeDrift(
        { failures: [{ route: '/broken', message: 'HTTP 503 | retry' }] },
        artifact,
        surfaces
      )
    );
    expect(markdown).toContain('UNPRICED: HTTP 503 \\| retry');
  });
});
