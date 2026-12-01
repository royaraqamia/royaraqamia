import { describe, expect, it } from 'vitest';

import { mergeCapabilities } from '../generate-capabilities.mjs';

/**
 * The cross-door half of `npm run check:tools` (ADR-0183, issue #1858): the
 * command must refuse an id the two doors declare with different terms, not
 * only report one of them.
 */
const capability = (overrides = {}) => ({
  id: 'news.get_latest_news',
  owner: 'news',
  kind: 'read',
  tier: 0,
  agentName: null,
  mcpName: null,
  ...overrides,
});

describe('check:tools cross-door merge', () => {
  it('accepts an id both doors declare with the same terms', () => {
    const merged = mergeCapabilities([capability()], [capability()]);
    expect(merged).toHaveLength(1);
    expect(merged[0].doors.sort()).toEqual(['mcp', 'turn']);
  });

  it('refuses the same id with a different tier on the two doors', () => {
    expect(() => mergeCapabilities([capability()], [capability({ tier: 1 })])).toThrow(
      /news\.get_latest_news/
    );
  });

  it('refuses the same id with a different kind on the two doors', () => {
    expect(() =>
      mergeCapabilities([capability()], [capability({ kind: 'write', tier: 1 })])
    ).toThrow(/news\.get_latest_news/);
  });

  it('refuses the same id with a different owner on the two doors', () => {
    expect(() => mergeCapabilities([capability()], [capability({ owner: 'rates' })])).toThrow(
      /news\.get_latest_news/
    );
  });
});
