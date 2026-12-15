import {
  APP_PERF_LAUNCH_MAX_MS,
  APP_PERF_MARK,
  APP_PERF_MEASURE,
  APP_PERF_TAP_MAX_MS,
  type AppPerfPlatform,
} from '@/shared/contracts/app-perf-limits';
import type { AppPerfLaunchPhases, AppPerfReport } from '@/shared/contracts/app-perf';
import { isBundledOrigin } from '@/shared/contracts/app-native';
import { SHELL_USER_AGENT_TOKEN } from '@/frontend/shared/shell-update';
import { transportUrl } from '@/frontend/transport/transport-url';
import { readCacheTelemetry } from '@/frontend/shared/read-cache-telemetry';

/**
 * The three marks and the measures they produce (#487) are declared in
 * `shared/contracts/app-perf-limits` so the paint gate reads the same names the
 * client writes (#558). Re-exported here because this is where a reader looks.
 */
export { APP_PERF_MARK, APP_PERF_MEASURE };

const REPORT_PATH = '/api/app-perf';
/** The page's own sub-marks inside the after-commit span (ADR-0275). */
const SURFACE_CHUNK_MARK = 'roya:surface-chunk';
const STORE_OPENED_MARK = 'roya:store-opened';
const TAP_MARK_PREFIX = 'roya:tap';
const PAINT_MARK_PREFIX = 'roya:paint';

/** The slice of the User Timing API this module needs, so a test can hand in a stub. */
export interface PerformanceLike {
  mark(name: string): unknown;
  measure(name: string, start?: string, end?: string): { duration: number };
  clearMarks(name?: string): void;
  clearMeasures(name?: string): void;
  /** Needed only to put the mark on the shell's fork-relative timeline. */
  timeOrigin?: number;
}

/** The bridge the installed shell injects; absent on the web and in tests. */
interface ShellPerfBridge {
  mark(name: 'boot' | 'shell' | 'content', wallClockMs: number): void;
  /**
   * The shell's page callbacks for the document whose `timeOrigin` is
   * `originMs`, as elapsed times from the process fork (#1639). The origin is
   * required: answering for whatever document the WebView is on pairs one
   * launch's boot with another's callback.
   */
  phases?(originMs: number): string;
}

/**
 * Reports the two launch marks to the shell (#1639). The page's beacon goes to
 * the Render logs, where it cannot tell the shell how much of a slow launch was
 * the document and how much was the app; the bridge writes the same marks to
 * logcat on the shell's own clock. Optional and silent everywhere else.
 */
function reportShellMark(
  perf: PerformanceLike,
  name: 'boot' | 'shell' | 'content',
  durationMs: number
): void {
  const origin = perf.timeOrigin;
  if (typeof origin !== 'number') return;
  const bridge = (globalThis as { RoyShellPerf?: ShellPerfBridge }).RoyShellPerf;
  try {
    bridge?.mark(name, origin + durationMs);
  } catch {
    // A mark is never worth breaking a paint over.
  }
}

/**
 * The shell's own phases, turned into the page's clock (#1639).
 *
 * The bridge answers elapsed times from the process fork: `boot` is the
 * document's `timeOrigin`, `committed` its first committed frame and `loaded` its
 * `load`. Subtracting `boot` gives what the launch budget is divided by — the
 * process before the document, the document before its first frame, and the
 * document's own load — so a slow launch can be attributed by construction
 * rather than by a device run.
 *
 * Absent everywhere but the installed shell, so the web and the PWA send exactly
 * the record they always did.
 */
export function readShellPhases(
  bridge: { phases?: (originMs: number) => string } | undefined = (
    globalThis as { RoyShellPerf?: { phases?: (originMs: number) => string } }
  ).RoyShellPerf,
  originMs: number | undefined = globalThis.performance?.timeOrigin,
  contentMs?: number
): AppPerfLaunchPhases | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bridge?.phases?.(originMs ?? -1) ?? 'null');
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;

  const raw = parsed as {
    boot?: unknown;
    started?: unknown;
    committed?: unknown;
    loaded?: unknown;
  };
  const phase = (value: unknown): number | null =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

  const boot = phase(raw.boot);
  const started = phase(raw.started);
  const committed = phase(raw.committed);
  const loaded = phase(raw.loaded);
  if (boot === null || committed === null) return null;
  // The WebView began loading before the document existed; anything else is
  // another launch's number (#1639).
  const webViewMs = started !== null && started <= boot ? started : undefined;

  const commitMs = committed - boot;
  if (commitMs < 0) return null;
  // The rows painted before the document's first committed frame means the two
  // numbers came from different documents; a launch with a wrong span is worse
  // than one with none (#1639).
  if (contentMs !== undefined && commitMs > contentMs) return null;

  const loadMs = loaded === null ? null : loaded - boot;
  const withWebView = webViewMs === undefined ? {} : { webViewMs };
  if (loadMs !== null && loadMs < commitMs) {
    return { bootMs: boot, commitMs, ...withWebView };
  }

  return loadMs === null
    ? { bootMs: boot, commitMs, ...withWebView }
    : { bootMs: boot, commitMs, loadMs, ...withWebView };
}

export interface AppPerfMarksDeps {
  perf?: PerformanceLike;
  fetchImpl?: typeof fetch;
  platform?: AppPerfPlatform;
  cold?: boolean;
  isOnline?: () => boolean;
  /** Runs once the browser has painted (two frames); injected by tests. */
  afterPaint?: (run: () => void) => void;
  /** Runs off the paint path; injected by tests. */
  defer?: (run: () => void) => void;
  /** Receives the record instead of the default beacon; injected by tests. */
  send?: (report: AppPerfReport) => void;
}

export interface AppPerfMarks {
  markBoot(): void;
  markShell(): void;
  markContent(): void;
  /** The selected app's surface chunk resolved. */
  markSurfaceChunk(): void;
  /** The Local Store finished opening for this launch. */
  markStoreOpened(): void;
  /** Marks the tap now; call the returned function once the mutation has updated the UI. */
  beginTap(): () => void;
}

/**
 * The launch and tap marks (#487). One `launch` record is sent per launch, when
 * the first content surface paints owned rows, and one `tap` record per local
 * mutation. The beacon is deferred off the paint path, uses `keepalive`, is
 * skipped while offline, and is never retried — the same guarantees as the
 * offline-miss beacon (ADR-0074), and no URL, user, session or client id in the
 * payload.
 *
 * Durations come from `performance.timeOrigin` (mark `boot` is `0` for all
 * practical purposes), so they include the document request that a cold open
 * pays and a warm one does not.
 *
 * The decision, the cold/warm rule and the boundary are ADR-0075.
 */
export function createAppPerfMarks(deps: AppPerfMarksDeps = {}): AppPerfMarks {
  const perf = deps.perf ?? globalThis.performance;
  const afterPaint = deps.afterPaint ?? defaultAfterPaint;
  const platform = () => deps.platform ?? detectAppPerfPlatform();
  const cold = () => deps.cold ?? detectColdLaunch();

  let booted = false;
  let shellMarked = false;
  let launchReported = false;
  let taps = 0;
  /** The page's own sub-marks, once each, in milliseconds from `boot`. */
  let surfaceChunkMs: number | null = null;
  let storeOpenedMs: number | null = null;

  function mark(name: string): void {
    try {
      perf.mark(name);
    } catch {
      // A WebView without User Timing is not worth breaking a paint over.
    }
  }

  function measure(name: string, start: string, end: string): number | null {
    try {
      return Math.round(perf.measure(name, start, end).duration);
    } catch {
      return null;
    }
  }

  function remember(report: AppPerfReport): void {
    if (deps.send) {
      deps.send(report);
      return;
    }
    const online = deps.isOnline ?? defaultIsOnline;
    if (!online()) return;
    const fetchImpl = deps.fetchImpl ?? defaultFetch;
    (deps.defer ?? defaultDefer)(() => {
      void fetchImpl(transportUrl(REPORT_PATH), {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      }).catch(() => undefined);
    });
  }

  function markBoot(): void {
    if (booted) return;
    booted = true;
    mark(APP_PERF_MARK.boot);
    // The shell needs the page's own zero point to turn its fork-relative marks
    // back into the budget's `boot → content` duration (#1639).
    reportShellMark(perf, 'boot', 0);
  }

  function markShell(): void {
    if (shellMarked) return;
    shellMarked = true;
    mark(APP_PERF_MARK.shell);
  }

  /**
   * The two marks inside the after-commit span (ADR-0275): the surface chunk
   * resolved, and the Local Store opened. They say which half of a slow
   * `commit → rows` is the chunk and which is the store, without a device run.
   */
  function markOnce(name: string): number | null {
    const duration = measure(`roya:${name}`, APP_PERF_MARK.boot, name);
    return duration;
  }

  function markSurfaceChunk(): void {
    if (launchReported || surfaceChunkMs !== null) return;
    mark(SURFACE_CHUNK_MARK);
    surfaceChunkMs = markOnce(SURFACE_CHUNK_MARK);
  }

  function markStoreOpened(): void {
    if (launchReported || storeOpenedMs !== null) return;
    mark(STORE_OPENED_MARK);
    storeOpenedMs = markOnce(STORE_OPENED_MARK);
  }

  function markContent(): void {
    if (launchReported) return;
    launchReported = true;
    // Measure after the frame that shows the rows, not the state update.
    afterPaint(() => {
      // A content surface that beat the layout's shell mark still reports a
      // launch; the two marks land in order, so neither duration is negative.
      if (!shellMarked) markShell();
      mark(APP_PERF_MARK.content);
      const shellMs = measure(APP_PERF_MEASURE.shell, APP_PERF_MARK.boot, APP_PERF_MARK.shell);
      const contentMs = measure(
        APP_PERF_MEASURE.content,
        APP_PERF_MARK.boot,
        APP_PERF_MARK.content
      );
      if (shellMs === null || contentMs === null) return;
      if (shellMs > APP_PERF_LAUNCH_MAX_MS || contentMs > APP_PERF_LAUNCH_MAX_MS) return;
      reportShellMark(perf, 'shell', shellMs);
      reportShellMark(perf, 'content', contentMs);
      // The shell's own clock, when this is the shell: the field record is the
      // only place a launch can be divided without a device (#1639).
      // The shell installs its interface after Capacitor has started the load,
      // so the `boot` sent at module init may have been dropped. The bridge takes
      // the first mark and the origin is the same number either way (#1639).
      reportShellMark(perf, 'boot', 0);
      const shellPhases = readShellPhases(undefined, perf.timeOrigin, contentMs);
      const phases = {
        ...(shellPhases ?? {}),
        ...(surfaceChunkMs === null ? {} : { chunkMs: surfaceChunkMs }),
        ...(storeOpenedMs === null ? {} : { storeMs: storeOpenedMs }),
      };
      // ADR-0284's two answers, beside the spans: whether a worker served the
      // navigation (`0` when none did) and whether the document came from the
      // bundle's own origin. Neither names the origin or the page.
      const navigation = navigationEntry();
      const workerStart = navigation?.workerStart;
      const cache = readCacheTelemetry().last;
      remember({
        version: 1,
        kind: 'launch',
        platform: platform(),
        cold: cold(),
        shellMs,
        contentMs,
        ...(Object.keys(phases).length === 0 ? {} : { phases }),
        ...(typeof workerStart === 'number' && Number.isInteger(workerStart) && workerStart >= 0
          ? { workerStart }
          : {}),
        localOrigin: isBundledOrigin(typeof location === 'undefined' ? undefined : location.origin),
        // The launch's first paint, when a surface read the cache before the
        // content mark (#2406). A launch with no cached read reports nothing.
        ...(cache === null ? {} : { cache: { hit: cache.tier !== 'network', ageMs: cache.ageMs } }),
      });
    });
  }

  function beginTap(): () => void {
    const tapMark = `${TAP_MARK_PREFIX}:${++taps}`;
    const paintMark = `${PAINT_MARK_PREFIX}:${taps}`;
    mark(tapMark);
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      afterPaint(() => {
        mark(paintMark);
        // One tap, one pair of marks: the taps that keep coming must not grow
        // the timeline for the rest of the session. The measure stays — under a
        // fixed name, replaced by the next tap — because the paint gate (#558)
        // reads the same number the beacon reports, and so does a trace.
        try {
          perf.clearMeasures(APP_PERF_MEASURE.tap);
        } catch {
          // Clearing is housekeeping; the record is what matters.
        }
        const paintMs = measure(APP_PERF_MEASURE.tap, tapMark, paintMark);
        try {
          perf.clearMarks(tapMark);
          perf.clearMarks(paintMark);
        } catch {
          // Same.
        }
        if (paintMs === null || paintMs > APP_PERF_TAP_MAX_MS) return;
        remember({ version: 1, kind: 'tap', platform: platform(), paintMs });
      });
    };
  }

  return { markBoot, markShell, markContent, markSurfaceChunk, markStoreOpened, beginTap };
}

let shared: AppPerfMarks | null = null;

function marks(): AppPerfMarks {
  shared ??= createAppPerfMarks();
  return shared;
}

/** Marks the earliest client-side point of the launch. */
export function markBoot(): void {
  marks().markBoot();
}

/** Marks the app chrome's first committed frame. */
export function markShell(): void {
  marks().markShell();
}

/** Marks owned rows painted from the Local Store, and sends the launch record once. */
export function markContent(): void {
  marks().markContent();
}

/** Marks the selected app's surface chunk resolved (ADR-0275's after-commit span). */
export function markSurfaceChunk(): void {
  marks().markSurfaceChunk();
}

/** Marks the Local Store opened, before its first read (ADR-0275). */
export function markStoreOpened(): void {
  marks().markStoreOpened();
}

/** Marks a local mutation's tap; call the returned function after the update that paints it. */
export function beginTap(): () => void {
  return marks().beginTap();
}

/**
 * `shell` for the Android shell, `pwa` for an installed app, `web` otherwise.
 * The Capacitor bridge is read inline rather than imported: `native-shell.ts`
 * imports `shared/contracts/auth`, which imports Zod, and this module rides the
 * client entry of every route.
 */
export function detectAppPerfPlatform(
  input: { userAgent?: string; standalone?: boolean; native?: boolean } = {}
): AppPerfPlatform {
  const userAgent =
    input.userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent);
  const native = input.native ?? isNativeShell();
  if (native || userAgent.includes(SHELL_USER_AGENT_TOKEN)) return 'shell';
  const standalone = input.standalone ?? prefersStandalone();
  return standalone ? 'pwa' : 'web';
}

/**
 * Whether this launch paid the network for its document. A reload and a
 * back/forward navigation are warm by definition; otherwise a document that
 * reports `transferSize === 0` came from Cache Storage or the HTTP cache, which
 * is what the program means by a warm open. No navigation entry (an unusual
 * WebView, an old browser) is reported as cold: the conservative reading.
 */
export function detectColdLaunch(entry?: { type?: string; transferSize?: number } | null): boolean {
  const navigation = entry === undefined ? navigationEntry() : entry;
  if (!navigation) return true;
  if (navigation.type === 'reload' || navigation.type === 'back_forward') return false;
  return navigation.transferSize !== 0;
}

function isNativeShell(): boolean {
  const capacitor = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

function prefersStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // iOS Safari predates `display-mode` here; its own flag is the reliable read.
  if ((navigator as { standalone?: boolean }).standalone === true) return true;
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  );
}

function navigationEntry(): { type?: string; transferSize?: number; workerStart?: number } | null {
  if (typeof performance === 'undefined') return null;
  if (typeof performance.getEntriesByType !== 'function') return null;
  const [entry] = performance.getEntriesByType('navigation');
  return (
    (entry as { type?: string; transferSize?: number; workerStart?: number } | undefined) ?? null
  );
}

function defaultIsOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function defaultFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, init);
}

function defaultDefer(run: () => void): void {
  const idle = (
    globalThis as {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => void;
    }
  ).requestIdleCallback;
  if (typeof idle === 'function') {
    idle(run, { timeout: 2000 });
    return;
  }
  setTimeout(run, 0);
}

function defaultAfterPaint(run: () => void): void {
  if (typeof requestAnimationFrame !== 'function') {
    setTimeout(run, 0);
    return;
  }
  requestAnimationFrame(() => requestAnimationFrame(run));
}
