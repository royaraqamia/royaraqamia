import { describe, expect, it } from 'vitest';

import {
  failureCalls,
  main,
  mappedSources,
  nativeViolations,
  routeViolations,
  unproducedCodes,
} from '../check-failure-codes.mjs';

/**
 * The failure-code gate (ADR-0279, #2477). The fixtures below are the two shapes
 * this class actually shipped with: a body the route composed, and a code the
 * screen maps to a sentence that no route produces. Both must be refused, so a
 * pull request cannot answer prose to a member whose screen had a word for it.
 */
describe('check:failure-codes', () => {
  it('reads every failure body a route answers, with its status', () => {
    const calls = failureCalls(
      [
        "return jsonResult(400, { success: false, error: 'طلب غير صالح' });",
        "return jsonResult(error.failure === 'plan_limit' ? 402 : 400, {",
        '  success: false,',
        "  code: 'plan_limit',",
        '});',
      ].join('\n')
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ status: '400' });
    expect(calls[1].status).toContain('402');
  });

  it('refuses a 4xx failure body with no code', () => {
    const prose = [
      "return jsonResult(400, { success: false, error: 'طلب غير صالح' });",
      "return jsonResult(404, {\n            success: false,\n            error: 'غير موجود.',\n          });",
    ].join('\n');

    expect(routeViolations(prose).map((row) => row.rule)).toEqual(['missing-code', 'missing-code']);
  });

  it('accepts a coded 4xx, and leaves 2xx and 5xx alone', () => {
    const accepted = [
      "return jsonResult(402, { success: false, code: 'plan_limit', error: 'حدّ.' });",
      "return jsonResult(500, { success: false, error: 'تعذّر.' });",
      "return jsonResult(502, { success: false, error: 'تعذّر.' });",
      'return jsonResult(200, { success: true });',
    ].join('\n');

    expect(routeViolations(accepted)).toEqual([]);
  });

  it('reads a comment as prose, not as a body', () => {
    const comment = [
      '// A failure body answers `{ success: false, code, error }` (ADR-0279).',
      ' * `jsonResult(400, { success: false, error })` is the shape this refuses.',
    ].join('\n');

    expect(routeViolations(comment)).toEqual([]);
  });

  it('names the sources that declare a map, with the route each holds', () => {
    const sources = mappedSources();

    expect(sources.map((source) => source.file)).toContain('shared/copy/mcp-store.json');
    const store = sources.find((source) => source.file === 'shared/copy/mcp-store.json');
    expect(store?.route).toBe('backend/controllers/mcp-marketplace.ts');
    expect(store?.codes).toEqual(['blocked', 'expired_state', 'plan_limit']);
    expect(store?.nativeProperty).toBeUndefined();
  });

  it('refuses a code no backend file produces', () => {
    const sources = [{ file: 'shared/copy/mcp-store.json', codes: ['plan_limit', 'made_up_code'] }];
    const missing = unproducedCodes(sources, "type Failure = 'plan_limit';");

    expect(missing).toEqual([{ file: 'shared/copy/mcp-store.json', code: 'made_up_code' }]);
  });

  it('draws the native map where the store tab lives', () => {
    expect(nativeViolations(mappedSources())).toEqual([]);
  });

  it('refuses a native map the drawing file does not read', () => {
    const missing = nativeViolations(
      [
        {
          file: 'shared/copy/mcp-store.json',
          codes: ['plan_limit'],
          nativeProperty: 'FAILURE_SENTENCES',
          nativeObject: 'McpStoreCopyElsewhere',
        },
      ],
      process.cwd(),
      {
        components: [
          {
            copySource: 'shared/copy/mcp-store.json',
            native: { component: 'android/MarketplaceTab.kt' },
          },
        ],
      }
    );

    expect(missing.map((row) => row.rule)).toEqual(['native-map-unread']);
    expect(missing[0].text).toContain('McpStoreCopyElsewhere.FAILURE_SENTENCES');
    expect(missing[0].text).toContain('MarketplaceTab.kt');
  });

  it('refuses a native map no parity row pairs with a file', () => {
    const missing = nativeViolations([
      {
        file: 'shared/copy/unpaired.json',
        codes: ['plan_limit'],
        nativeProperty: 'FAILURE_SENTENCES',
        nativeObject: 'UnpairedCopy',
      },
    ]);

    expect(missing.map((row) => row.rule)).toEqual(['native-drawer-missing']);
  });

  it('passes on the tree it ships with', () => {
    const lines = [];
    const code = main({ log: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(lines).toEqual([
      'Every mapped 4xx carries a code, every mapped code has a route, and every native map is drawn.',
    ]);
  });
});
