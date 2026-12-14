import { describe, expect, it, vi } from 'vitest';
import {
  createAppPerfMarks,
  detectAppPerfPlatform,
  detectColdLaunch,
  readShellPhases,
  APP_PERF_MARK,
  APP_PERF_MEASURE,
} from '@/frontend/shared/perf-marks';
import type { AppPerfReport } from '@/shared/contracts/app-perf';

/**
 * A User Timing stub with a clock: marks are timestamps, so a duration is the
 * distance the test moves the clock between them.
 */
function userTiming() {
  const marks = new Map<string, number>();
  const measures = new Map<string, number>();
  let now = 0;

  return {
    perf: {
      timeOrigin: 1_000,
      mark(name: string) {
        marks.set(name, now);
      },
      measure(name: string, start?: string, end?: string) {
        const from = start === undefined ? 0 : marks.get(start);
        const to = end === undefined ? now : marks.get(end);
        if (from === undefined || to === undefined) throw new Error('missing mark');
        measures.set(name, to - from);
        return { duration: to - from };
      },
      clearMarks(name?: string) {
        if (name === undefined) marks.clear();
        else marks.delete(name);
      },
      clearMeasures(name?: string) {
        if (name === undefined) measures.clear();
        else measures.delete(name);
      },
    },
    advance(ms: number) {
      now += ms;
    },
    marks,
    measures,
  };
}

function harness(overrides: Parameters<typeof createAppPerfMarks>[0] = {}) {
  const timing = userTiming();
  const sent: AppPerfReport[] = [];

  const marks = createAppPerfMarks({
    perf: timing.perf,
    platform: 'web',
    cold: true,
    isOnline: () => true,
    afterPaint: (run) => run(),
    defer: (run) => run(),
    send: (report) => sent.push(report),
    ...overrides,
  });

  return { marks, timing, sent };
}

/** The default send path: a stubbed `fetch` instead of a captured record. */
function beacon(overrides: Parameters<typeof createAppPerfMarks>[0] = {}) {
  const timing = userTiming();
  const fetchImpl = vi.fn(async () => ({ ok: true }) as Response);
  const marks = createAppPerfMarks({
    perf: timing.perf,
    platform: 'web',
    cold: true,
    fetchImpl,
    isOnline: () => true,
    afterPaint: (run) => run(),
    defer: (run) => run(),
    ...overrides,
  });

  return { marks, timing, fetchImpl };
}

describe('app perf marks', () => {
  it('sends one launch record with boot → shell and boot → content', () => {
    const timing = userTiming();
    const sent: AppPerfReport[] = [];
    const marks = createAppPerfMarks({
      perf: timing.perf,
      platform: 'pwa',
      cold: false,
      send: (report) => sent.push(report),
      afterPaint: (run) => run(),
    });

    marks.markBoot();
    timing.advance(40);
    marks.markShell();
    timing.advance(85);
    marks.markContent();

    // jsdom's origin is not the bundle's, so the launch says so (ADR-0284).
    expect(sent).toEqual([
      {
        version: 1,
        kind: 'launch',
        platform: 'pwa',
        cold: false,
        shellMs: 40,
        contentMs: 125,
        localOrigin: false,
      },
    ]);
  });

  it('carries the page’s own sub-marks on a launch (#1639)', () => {
    const web = harness();
    web.marks.markBoot();
    web.timing.advance(600);
    web.marks.markSurfaceChunk();
    web.timing.advance(100);
    web.marks.markStoreOpened();
    web.timing.advance(200);
    web.marks.markContent();

    expect(web.sent[0]).toMatchObject({
      platform: 'web',
      contentMs: 900,
      phases: { chunkMs: 600, storeMs: 700 },
    });
  });

  it('sends no phases when no sub-mark and no shell answered', () => {
    const web = harness();
    web.marks.markBoot();
    web.timing.advance(50);
    web.marks.markContent();

    expect(web.sent[0]).not.toHaveProperty('phases');
  });

  it('reports both launch marks to the installed shell on its own clock', () => {
    // #1639: the field beacon cannot attribute a slow launch from the Render
    // logs. The shell reads these two marks on a fork-relative timeline instead.
    const timing = userTiming();
    const bridge = { mark: vi.fn() };
    (globalThis as { RoyShellPerf?: typeof bridge }).RoyShellPerf = bridge;
    try {
      const marks = createAppPerfMarks({
        perf: { ...timing.perf, timeOrigin: 1_000_000 },
        platform: 'shell',
        cold: true,
        isOnline: () => false,
        afterPaint: (run) => run(),
      });
      marks.markBoot();
      timing.advance(40);
      marks.markShell();
      timing.advance(85);
      marks.markContent();
      expect(bridge.mark).toHaveBeenCalledWith('boot', 1_000_000);
      expect(bridge.mark).toHaveBeenCalledWith('shell', 1_000_040);
      expect(bridge.mark).toHaveBeenCalledWith('content', 1_000_125);
    } finally {
      delete (globalThis as { RoyShellPerf?: unknown }).RoyShellPerf;
    }
  });

  it('writes the marks a profiler can read, once each', () => {
    const { marks, timing } = harness();

    marks.markBoot();
    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    marks.markShell();
    timing.advance(10);
    marks.markContent();

    expect([...timing.marks.keys()]).toEqual([
      APP_PERF_MARK.boot,
      APP_PERF_MARK.shell,
      APP_PERF_MARK.content,
    ]);
  });

  it('reports only the first content surface of a launch', () => {
    const { marks, timing, sent } = harness();

    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    timing.advance(10);
    marks.markContent();
    timing.advance(500);
    marks.markContent();

    expect(sent).toHaveLength(1);
  });

  it('keeps the durations ordered when a content surface marks before the shell', () => {
    const { marks, timing, sent } = harness();

    marks.markBoot();
    timing.advance(25);
    marks.markContent();

    expect(sent).toHaveLength(1);
    const report = sent[0] as Extract<AppPerfReport, { kind: 'launch' }>;
    expect(report.shellMs).toBeLessThanOrEqual(report.contentMs);
    expect(timing.marks.has(APP_PERF_MARK.shell)).toBe(true);
  });

  it('drops a launch that took longer than the accepted ceiling', () => {
    const { marks, timing, sent } = harness();

    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    timing.advance(700_000);
    marks.markContent();

    expect(sent).toEqual([]);
  });

  it('reports one tap record per local mutation and clears its marks', () => {
    const { marks, timing, sent } = harness();

    marks.markBoot();
    const first = marks.beginTap();
    timing.advance(35);
    first();
    const second = marks.beginTap();
    timing.advance(12);
    second();

    expect(sent).toEqual([
      { version: 1, kind: 'tap', platform: 'web', paintMs: 35 },
      { version: 1, kind: 'tap', platform: 'web', paintMs: 12 },
    ]);
    const leftover = [...timing.marks.keys()].filter((name) => name.includes('tap'));
    expect(leftover).toEqual([]);
    // The measure survives so the paint gate and a trace can read the number the
    // beacon reported (#558): one entry, replaced by the next tap.
    expect(timing.measures.get(APP_PERF_MEASURE.tap)).toBe(12);
  });

  it('finishes a tap once, so a double call cannot double count', () => {
    const { marks, sent } = harness();

    const painted = marks.beginTap();
    painted();
    painted();

    expect(sent).toHaveLength(1);
  });

  it('drops a tap whose paint came after the app sat in the background', () => {
    const { marks, timing, sent } = harness();

    const painted = marks.beginTap();
    timing.advance(61_000);
    painted();

    expect(sent).toEqual([]);
  });

  it('never sends while offline', () => {
    const { marks, timing, fetchImpl } = beacon({ isOnline: () => false });

    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    marks.markContent();
    marks.beginTap()();

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('beacons after the paint, kept alive, without credentials', () => {
    const { marks, timing, fetchImpl } = beacon();

    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    timing.advance(10);
    marks.markContent();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/app-perf');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
  });

  it('carries nothing that could name a person, a page or a session', () => {
    const { marks, timing, fetchImpl } = beacon();
    const allowed = new Set([
      'version',
      'kind',
      'platform',
      'cold',
      'shellMs',
      'contentMs',
      'paintMs',
      'workerStart',
      'localOrigin',
      'cache',
    ]);

    marks.markBoot();
    timing.advance(10);
    marks.markShell();
    marks.markContent();
    marks.beginTap()();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const call of fetchImpl.mock.calls) {
      const body = JSON.parse(String((call as unknown as [string, RequestInit])[1].body));
      expect(Object.keys(body).every((key) => allowed.has(key))).toBe(true);
      expect(JSON.stringify(body)).not.toMatch(/"(url|path|page|user|userId|session|clientId)"/);
    }
  });

  it('survives a WebView with no User Timing at all', () => {
    const marks = createAppPerfMarks({
      perf: {
        mark: () => {
          throw new Error('no user timing');
        },
        measure: () => {
          throw new Error('no user timing');
        },
        clearMarks: () => {},
        clearMeasures: () => {},
      },
      send: vi.fn(),
      afterPaint: (run) => run(),
    });

    expect(() => {
      marks.markBoot();
      marks.markShell();
      marks.markContent();
      marks.beginTap()();
    }).not.toThrow();
  });
});

/**
 * The shell's own phases (#1639): the bridge answers elapsed times from the
 * process fork, and the page turns them into offsets from its own start.
 */
describe('readShellPhases', () => {
  const bridge = (answer: unknown) => ({
    phases: (originMs: number) =>
      originMs === 1_000 ? (typeof answer === 'string' ? answer : JSON.stringify(answer)) : 'null',
  });
  const ask = (answer: unknown, contentMs?: number) =>
    readShellPhases(bridge(answer), 1_000, contentMs);

  it('turns the fork-relative callbacks into the document’s own clock', () => {
    expect(ask({ boot: 210, started: 180, committed: 1150, loaded: 2000 })).toEqual({
      bootMs: 210,
      commitMs: 940,
      loadMs: 1790,
      webViewMs: 180,
    });
  });

  it('drops a WebView start that came after the document, which is another launch’s', () => {
    expect(ask({ boot: 210, started: 400, committed: 1150 })?.webViewMs).toBeUndefined();
  });

  it('reports no load phase when the rows painted before load', () => {
    expect(ask({ boot: 210, committed: 1150 })).toEqual({
      bootMs: 210,
      commitMs: 940,
    });
  });

  it('answers nothing for a web launch, a malformed answer or an impossible one', () => {
    expect(readShellPhases(undefined, 1_000)).toBeNull();
    expect(readShellPhases({}, 1_000)).toBeNull();
    expect(ask('{not json')).toBeNull();
    expect(ask({ committed: 1150 })).toBeNull();
    expect(ask({ boot: 900, committed: 400 })).toBeNull();
    expect(ask({ boot: 210, committed: 1150, loaded: 300 })).toEqual({
      bootMs: 210,
      commitMs: 940,
    });
  });

  it('sends the phases on a shell launch and not on a web one', () => {
    const shellTiming = userTiming();
    const shellSent: AppPerfReport[] = [];
    const bridgeMarks: Array<[string, number]> = [];
    (globalThis as { RoyShellPerf?: unknown }).RoyShellPerf = {
      mark: (name: string, at: number) => {
        bridgeMarks.push([name, at]);
      },
      phases: (originMs: number) =>
        originMs === 1_000 ? JSON.stringify({ boot: 210, committed: 1150, loaded: 2000 }) : 'null',
    };
    try {
      const shellMarks = createAppPerfMarks({
        perf: shellTiming.perf,
        platform: 'shell',
        cold: true,
        send: (report) => shellSent.push(report),
        afterPaint: (run) => run(),
      });
      shellMarks.markBoot();
      // The rows paint after the document's first committed frame, as they do
      // in the field: a commit later than the content mark is another
      // document, and `readShellPhases` drops it.
      shellTiming.advance(1_500);
      shellMarks.markContent();

      expect(shellSent[0]).toMatchObject({
        platform: 'shell',
        phases: { bootMs: 210, commitMs: 940, loadMs: 1790 },
      });
      // The interface is installed after the load begins, so the zero point is
      // sent again with the record: the bridge takes the first one it sees.
      expect(bridgeMarks.filter(([name]) => name === 'boot')).toEqual([
        ['boot', 1_000],
        ['boot', 1_000],
      ]);
    } finally {
      delete (globalThis as { RoyShellPerf?: unknown }).RoyShellPerf;
    }

    const web = harness();
    web.marks.markBoot();
    web.timing.advance(50);
    web.marks.markContent();
    expect(web.sent[0]).not.toHaveProperty('phases');
  });
});

describe('detectAppPerfPlatform', () => {
  it('calls the native shell a shell, by bridge or by user agent', () => {
    expect(detectAppPerfPlatform({ native: true, userAgent: '', standalone: false })).toBe('shell');
    expect(
      detectAppPerfPlatform({ native: false, userAgent: 'Mozilla/5.0 RoyaraqamiaShell/1.2.3+7' })
    ).toBe('shell');
  });

  it('reads an installed app as pwa and a browser tab as web', () => {
    expect(
      detectAppPerfPlatform({ native: false, userAgent: 'Mozilla/5.0', standalone: true })
    ).toBe('pwa');
    expect(
      detectAppPerfPlatform({ native: false, userAgent: 'Mozilla/5.0', standalone: false })
    ).toBe('web');
  });
});

describe('detectColdLaunch', () => {
  it('treats a document that crossed the network as cold', () => {
    expect(detectColdLaunch({ type: 'navigate', transferSize: 42_000 })).toBe(true);
  });

  it('treats a cached document, a reload and a back navigation as warm', () => {
    expect(detectColdLaunch({ type: 'navigate', transferSize: 0 })).toBe(false);
    expect(detectColdLaunch({ type: 'reload', transferSize: 42_000 })).toBe(false);
    expect(detectColdLaunch({ type: 'back_forward', transferSize: 0 })).toBe(false);
  });

  it('defaults to cold when the browser reports no navigation entry', () => {
    expect(detectColdLaunch(null)).toBe(true);
  });
});
