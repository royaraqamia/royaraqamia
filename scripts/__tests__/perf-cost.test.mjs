import { describe, expect, it, vi } from 'vitest';

import {
  comparableDeltas,
  DEFAULT_DAYS_BACK,
  fetchDelta,
  fetchOriginSamples,
  formatDeltaTable,
  formatOriginTable,
  parseDay,
  shiftDay,
  today,
} from '../perf-cost.mjs';

const DELTA = [
  {
    day_a: '2026-11-22',
    day_b: '2026-11-29',
    lens: 'mean',
    queryid: 2001,
    query: 'select notifications where user_id=$1',
    calls_a: 500,
    calls_b: 600,
    window_calls: 100,
    mean_a_ms: 5.91,
    mean_b_ms: 8.94,
    window_mean_ms: 23.09,
    window_total_ms: 2309,
    delta_ms: 3.03,
    is_new: false,
    stats_reset_a: '2026-07-18T08:00:00Z',
    stats_reset_b: '2026-07-18T08:00:00Z',
    dealloc_a: 16,
    dealloc_b: 16,
    reset_between: false,
  },
  {
    day_a: '2026-11-22',
    day_b: '2026-11-29',
    lens: 'busy',
    queryid: 3001,
    query: 'select mcp_catalog_servers where published',
    calls_a: 200,
    calls_b: 200,
    window_calls: 0,
    mean_a_ms: 4,
    mean_b_ms: 4,
    window_mean_ms: 0,
    window_total_ms: 0,
    delta_ms: 0,
    is_new: false,
    stats_reset_a: '2026-07-18T08:00:00Z',
    stats_reset_b: '2026-11-28T08:00:00Z',
    dealloc_a: 16,
    dealloc_b: 17,
    reset_between: true,
  },
  {
    day_a: '2026-11-22',
    day_b: '2026-11-29',
    lens: 'total',
    queryid: 4001,
    query: 'select get_usage_counters(p_user_id := $1)',
    calls_a: 0,
    calls_b: 30,
    window_calls: 30,
    mean_a_ms: 0,
    mean_b_ms: 30,
    window_mean_ms: 30,
    window_total_ms: 900,
    delta_ms: null,
    is_new: true,
    stats_reset_a: '2026-07-18T08:00:00Z',
    stats_reset_b: '2026-07-18T08:00:00Z',
    dealloc_a: 16,
    dealloc_b: 16,
    reset_between: false,
  },
];

const ORIGIN = {
  day: '2026-11-29',
  hour: 14,
  window_seconds: 3600,
  requests: 1200,
  rps: 0.33,
  p50_ms: 42.1,
  p95_ms: 180.5,
  errors_5xx: 2,
  memory_mb: 912,
};

describe('days', () => {
  it('defaults to a week before today', () => {
    expect(DEFAULT_DAYS_BACK).toBe(7);
    expect(today(new Date('2026-11-29T23:30:00Z'))).toBe('2026-11-29');
    expect(shiftDay('2026-11-29', -7)).toBe('2026-11-22');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('refuses a malformed day instead of querying the wrong window', () => {
    expect(parseDay('2026-11-29')).toBe('2026-11-29');
    for (const value of ['11/29/2026', '2026-02-30', '2026-11-2', '']) {
      expect(() => parseDay(value)).toThrow(/a day must look like/);
    }
  });
});

describe('tables', () => {
  it('prints the window and the change in the shape average', () => {
    const table = formatDeltaTable([DELTA[0]]);
    expect(table).toContain('window mean ms');
    expect(table).toContain('23.09');
    expect(table).toContain('+3.03');
    expect(table).toContain('no');
  });

  it('prints a first appearance as new instead of a delta', () => {
    const table = formatDeltaTable([DELTA[2]]);
    expect(table).toContain('new this window');
    expect(table).toContain('yes');
    expect(table).not.toContain('null');
  });

  it('prints the origin half with its hour and memory column', () => {
    const table = formatOriginTable([ORIGIN]);
    expect(table).toContain('p95 ms');
    expect(table).toContain('180.5');
    expect(table).toContain('912');
    expect(table).toContain('14');
  });

  it('withholds a comparison that crossed a reset or a deallocation', () => {
    expect(comparableDeltas(DELTA)).toEqual([DELTA[0], DELTA[2]]);
  });
});

describe('reads', () => {
  it('posts the named shape and both days to the delta function', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => DELTA });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const rows = await fetchDelta(
        'https://example.supabase.co',
        'key',
        'notifications',
        '2026-11-22',
        '2026-11-29'
      );
      expect(rows).toEqual(DELTA);
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://example.supabase.co/rest/v1/rpc/db_query_cost_delta'
      );
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
        p_query: 'notifications',
        p_day_a: '2026-11-22',
        p_day_b: '2026-11-29',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads only the retention window of origin samples', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [ORIGIN] });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const rows = await fetchOriginSamples('https://example.supabase.co', 'key', '2026-11-22');
      expect(rows).toEqual([ORIGIN]);
      expect(fetchMock.mock.calls[0][0]).toContain('day=gte.2026-11-22');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('throws on a failed read instead of printing an empty series', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 42501, text: async () => 'permission denied' })
    );
    try {
      await expect(
        fetchDelta('https://example.supabase.co', 'key', '', '2026-11-22', '2026-11-29')
      ).rejects.toThrow(/42501/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
