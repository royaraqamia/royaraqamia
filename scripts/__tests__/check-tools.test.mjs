import { describe, expect, it } from 'vitest';

import { assertDoorParity, mergeCapabilities } from '../generate-capabilities.mjs';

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

/**
 * The one-door half (#1858): a capability only one door declares is a recorded
 * gap, and a row that no longer describes a gap is a lie the gate must retire.
 */
const exemptions = (entries = [], reasons = { 'turn-only': 'Read the turn calls alone.' }) => ({
  reasons,
  entries,
});

describe('check:tools one-door table', () => {
  it('accepts a one-door id with a recorded row and reports the counts', () => {
    const result = assertDoorParity(
      [capability({ id: 'notes.list_notes' }), capability()],
      [capability(), capability({ id: 'certificates.list', owner: 'certificates' })],
      exemptions([
        { id: 'notes.list_notes', door: 'turn', reason: 'turn-only' },
        { id: 'certificates.list', door: 'mcp', reason: 'turn-only' },
      ])
    );

    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({ gaps: 2, shared: 1, distinct: 3 });
  });

  it('refuses a one-door id with no row', () => {
    const result = assertDoorParity([capability({ id: 'notes.list_notes' })], [], exemptions());

    expect(result.errors).toEqual([expect.stringMatching(/notes\.list_notes.*turn door only/)]);
  });

  it('refuses a row that names the wrong door', () => {
    const result = assertDoorParity(
      [capability({ id: 'notes.list_notes' })],
      [],
      exemptions([{ id: 'notes.list_notes', door: 'mcp', reason: 'turn-only' }])
    );

    expect(result.errors).toEqual([expect.stringMatching(/recorded as mcp-only/)]);
  });

  it('refuses a row for an id that now projects to both doors', () => {
    const result = assertDoorParity(
      [capability()],
      [capability()],
      exemptions([{ id: 'news.get_latest_news', door: 'turn', reason: 'turn-only' }])
    );

    expect(result.errors).toEqual([expect.stringMatching(/projects to both doors now/)]);
  });

  it('refuses a row for an id neither door declares', () => {
    const result = assertDoorParity(
      [],
      [],
      exemptions([{ id: 'ghost.tool', door: 'turn', reason: 'turn-only' }])
    );

    expect(result.errors).toEqual([expect.stringMatching(/ghost\.tool.*neither door/)]);
  });

  it('refuses an undefined reason and a duplicate row', () => {
    const result = assertDoorParity(
      [capability({ id: 'notes.list_notes' })],
      [],
      exemptions(
        [
          { id: 'notes.list_notes', door: 'turn', reason: 'ghost-reason' },
          { id: 'notes.list_notes', door: 'turn', reason: 'turn-only' },
        ],
        { 'turn-only': 'Read the turn calls alone.' }
      )
    );

    expect(result.errors).toEqual([
      expect.stringMatching(/notes\.list_notes names reason "ghost-reason"/),
      expect.stringMatching(/notes\.list_notes has two rows/),
    ]);
  });

  it('refuses a row that is missing its door or reason', () => {
    const result = assertDoorParity([], [], exemptions([{ id: 'news.get_latest_news' }]));

    expect(result.errors).toEqual([expect.stringMatching(/needs an id, a door and a reason/)]);
  });
});
