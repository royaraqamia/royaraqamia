import { describe, expect, it } from 'vitest';
import {
  formatTable,
  parseRecord,
  parseWindow,
  percentile,
  readRecords,
  rowToRecord,
  summarize,
} from '../perf-field.mjs';

const LAUNCH = {
  version: 1,
  kind: 'launch',
  platform: 'shell',
  cold: true,
  shellMs: 400,
  contentMs: 820,
};
const TAP = { version: 1, kind: 'tap', platform: 'web', paintMs: 38 };
const VITALS = {
  version: 1,
  kind: 'vitals',
  platform: 'web',
  lcpMs: 2100,
  cls: 0.04,
  inpMs: 120,
  ttfbMs: 300,
};

/** A Vercel JSON log line, with the record where `logger.info` puts it. */
function line(payload) {
  return JSON.stringify({
    level: 'info',
    message: `[INFO] [app-perf] ${JSON.stringify(payload)}`,
    timestamp: 1_700_000_000_000,
  });
}

describe('parseRecord', () => {
  it('reads a launch and a tap out of the log message', () => {
    expect(parseRecord(line(LAUNCH))).toEqual({
      kind: 'launch',
      platform: 'shell',
      cold: true,
      shellMs: 400,
      contentMs: 820,
    });
    expect(parseRecord(line(TAP))).toEqual({ kind: 'tap', platform: 'web', paintMs: 38 });
  });

  it('reads field vitals and keeps their four numbers', () => {
    expect(parseRecord(line(VITALS))).toEqual({
      kind: 'vitals',
      platform: 'web',
      lcpMs: 2100,
      cls: 0.04,
      inpMs: 120,
      ttfbMs: 300,
    });
  });

  it('finds the record whatever field the CLI puts the message in', () => {
    const entry = JSON.stringify({ text: `[app-perf] ${JSON.stringify(TAP)}` });
    expect(parseRecord(entry)).toEqual({ kind: 'tap', platform: 'web', paintMs: 38 });
  });

  it('drops anything it cannot read rather than guessing', () => {
    for (const input of [
      'not json',
      JSON.stringify({ message: 'a request line' }),
      line({ ...LAUNCH, platform: 'desktop' }),
      line({ ...LAUNCH, kind: 'unknown' }),
      line({ ...LAUNCH, contentMs: -1 }),
      line({ ...TAP, paintMs: 'fast' }),
    ]) {
      expect(parseRecord(input)).toBeNull();
    }
  });
});

describe('percentile', () => {
  it('uses the nearest rank, so every value is one of the samples', () => {
    expect(percentile([4, 1, 3, 2], 0.75)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
    expect(percentile([42], 0.75)).toBe(42);
    expect(percentile([], 0.75)).toBeNull();
  });
});

describe('summarize', () => {
  it('splits launches by platform and cold/warm, and taps by platform', () => {
    const rows = summarize([
      { kind: 'launch', platform: 'web', cold: true, shellMs: 500, contentMs: 1000 },
      { kind: 'launch', platform: 'web', cold: true, shellMs: 100, contentMs: 300 },
      { kind: 'launch', platform: 'web', cold: false, shellMs: 40, contentMs: 90 },
      { kind: 'launch', platform: 'shell', cold: false, shellMs: 20, contentMs: 60 },
      { kind: 'tap', platform: 'web', paintMs: 20 },
      { kind: 'tap', platform: 'web', paintMs: 60 },
      { kind: 'tap', platform: 'web', paintMs: 40 },
      { kind: 'tap', platform: 'shell', paintMs: 30 },
    ]);

    expect(rows).toEqual([
      {
        kind: 'launch',
        platform: 'web',
        cold: true,
        samples: 2,
        shellMs: 500,
        contentMs: 1000,
        bootMs: null,
        commitMs: null,
        loadMs: null,
        chunkMs: null,
        storeMs: null,
        webViewMs: null,
        paintMs: null,
      },
      {
        kind: 'launch',
        platform: 'web',
        cold: false,
        samples: 1,
        shellMs: 40,
        contentMs: 90,
        bootMs: null,
        commitMs: null,
        loadMs: null,
        chunkMs: null,
        storeMs: null,
        webViewMs: null,
        paintMs: null,
      },
      {
        kind: 'launch',
        platform: 'shell',
        cold: false,
        samples: 1,
        shellMs: 20,
        contentMs: 60,
        bootMs: null,
        commitMs: null,
        loadMs: null,
        chunkMs: null,
        storeMs: null,
        webViewMs: null,
        paintMs: null,
      },
      {
        kind: 'tap',
        platform: 'web',
        cold: null,
        samples: 3,
        shellMs: null,
        contentMs: null,
        paintMs: 60,
      },
      {
        kind: 'tap',
        platform: 'shell',
        cold: null,
        samples: 1,
        shellMs: null,
        contentMs: null,
        paintMs: 30,
      },
    ]);
  });

  it('groups vitals by platform and reports their p75', () => {
    const rows = summarize([
      { ...VITALS, lcpMs: 1000 },
      { ...VITALS, lcpMs: 2000 },
    ]);

    expect(rows).toMatchObject([
      {
        kind: 'vitals',
        platform: 'web',
        samples: 2,
        lcpMs: 2000,
        cls: 0.04,
        inpMs: 120,
        ttfbMs: 300,
      },
    ]);
  });

  it('lists platforms in the order the contract names them', () => {
    const rows = summarize([
      { kind: 'tap', platform: 'shell', paintMs: 1 },
      { kind: 'tap', platform: 'pwa', paintMs: 1 },
      { kind: 'tap', platform: 'web', paintMs: 1 },
    ]);

    expect(rows.map((row) => row.platform)).toEqual(['web', 'pwa', 'shell']);
  });
});

describe('readRecords', () => {
  it('counts the lines it could not use', () => {
    const text = [line(LAUNCH), '{broken', '', line(TAP)].join('\n');

    const { records, ignored } = readRecords(text);

    expect(records).toHaveLength(2);
    expect(ignored).toBe(1);
  });
});

describe('the shell’s own phases (#1639)', () => {
  it('carries the phase columns and reports them as their own p75s', () => {
    const row = rowToRecord({
      kind: 'launch',
      platform: 'shell',
      cold: true,
      shell_ms: 400,
      content_ms: 820,
      phase_boot_ms: 210,
      phase_commit_ms: 940,
      phase_load_ms: 1790,
    });

    expect(row).toMatchObject({ bootMs: 210, commitMs: 940, loadMs: 1790 });

    const table = formatTable(
      summarize([row, { ...row, bootMs: 260, commitMs: 1100, loadMs: null }])
    );
    expect(table).toContain('boot p75');
    expect(table).toContain('commit p75');
    expect(table).toContain('load p75');
    // Nearest rank over two samples: the larger of each pair.
    expect(table).toContain('260 ms');
    expect(table).toContain('1100 ms');
  });

  it('carries the page’s sub-marks from a row and reports their p75s (#1639)', () => {
    const row = rowToRecord({
      kind: 'launch',
      platform: 'web',
      cold: true,
      shell_ms: 400,
      content_ms: 900,
      phase_chunk_ms: 600,
      phase_store_ms: 700,
    });

    expect(row).toMatchObject({
      chunkMs: 600,
      storeMs: 700,
      bootMs: null,
      commitMs: null,
      webViewMs: null,
    });

    const table = formatTable(summarize([row, { ...row, chunkMs: 640, storeMs: 760 }]));
    expect(table).toContain('chunk p75');
    expect(table).toContain('store p75');
    expect(table).toContain('640 ms');
    expect(table).toContain('760 ms');
  });

  it('reads the phases out of a log line, which is the file input', () => {
    const record = parseRecord(
      line({ ...LAUNCH, phases: { bootMs: 210, commitMs: 940, loadMs: 1790 } })
    );

    expect(record).toMatchObject({ bootMs: 210, commitMs: 940, loadMs: 1790 });
  });
});

describe('formatTable', () => {
  it('prints the three numbers with a dash where a group has none', () => {
    const table = formatTable(summarize([LAUNCH, TAP]));

    expect(table).toContain('content p75');
    expect(table).toContain('820 ms');
    expect(table).toContain('38 ms');
    expect(table).toContain('cold');
  });
});

describe('rowToRecord', () => {
  it('reads a row of perf_samples as the same record the log line carried', () => {
    expect(
      rowToRecord({
        kind: 'launch',
        platform: 'shell',
        cold: true,
        shell_ms: 400,
        content_ms: 820,
        paint_ms: null,
        lcp_ms: null,
        cls: null,
        inp_ms: null,
        ttfb_ms: null,
        recorded_at: '2026-11-28T09:00:00.000Z',
      })
    ).toEqual({
      kind: 'launch',
      platform: 'shell',
      cold: true,
      shellMs: 400,
      contentMs: 820,
      bootMs: null,
      commitMs: null,
      loadMs: null,
      chunkMs: null,
      storeMs: null,
      webViewMs: null,
    });

    expect(
      rowToRecord({
        kind: 'vitals',
        platform: 'web',
        lcp_ms: 2100,
        cls: 0.04,
        inp_ms: 120,
        ttfb_ms: 300,
      })
    ).toEqual({ kind: 'vitals', platform: 'web', lcpMs: 2100, cls: 0.04, inpMs: 120, ttfbMs: 300 });
  });

  it('drops a row that is missing what its kind requires', () => {
    for (const row of [
      null,
      { kind: 'launch', platform: 'web', cold: true, shell_ms: 1 },
      { kind: 'launch', platform: 'desktop', cold: true, shell_ms: 1, content_ms: 2 },
      { kind: 'tap', platform: 'web', paint_ms: null },
      { kind: 'vitals', platform: 'web', lcp_ms: 1, cls: null, inp_ms: 1, ttfb_ms: 1 },
      { kind: 'origin', platform: 'web' },
    ]) {
      expect(rowToRecord(row)).toBeNull();
    }
  });
});

describe('parseWindow', () => {
  it('turns the documented windows into seconds', () => {
    expect(parseWindow('30m')).toBe(1800);
    expect(parseWindow('1h')).toBe(3600);
    expect(parseWindow('24h')).toBe(86_400);
    expect(parseWindow('7d')).toBe(604_800);
  });

  it('refuses anything docker logs would not take', () => {
    for (const value of ['', '24', '1w', '-1h', '1.5h', undefined]) {
      expect(() => parseWindow(value)).toThrow(/--since/);
    }
  });
});
