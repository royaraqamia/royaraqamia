import {
  SHELL_MANIFEST_PATH,
  SHELL_USER_AGENT_TOKEN,
  shellVersionFromUserAgent,
  shellVersionNameFromUserAgent,
} from '@/shared/app-update';
import { transportUrl } from '@/frontend/transport/transport-url';
import { logger } from './logger';

/**
 * Whether the Android shell is behind the APK published beside the site (ADR-0043).
 *
 * The shell is a remote-URL app (ADR-0036): its web half updates the way the site
 * does (ADR-0042), while the installed APK only moves when someone installs one.
 * The shell asks the user about a newer APK itself — natively, because the page
 * cannot reach native APIs reliably: with `server.url` set, Capacitor's bridge
 * reaches the document through a proxy, and on the WebView the app still meets on
 * older devices one failed proxied request takes the injected script with it, so
 * `window.Capacitor` is simply absent. An implementation that needed the bridge
 * would silently do nothing on those devices.
 *
 * What the page still needs is one bit — *is the shell already asking?* — so that
 * the two never speak at once. The shell states it where every document can read
 * it: its own user agent. Two spellings, and both have to stay readable, because
 * an installed shell can only ever send the one it was built with:
 *
 *   `RoyaraqamiaShell/20003`        — the counter, all a shell before ADR-0046 sent
 *   `RoyaraqamiaShell/1.0.3+20003`  — the version a user reads, then the counter
 *
 * The page compares the counter with the manifest on its own origin, and holds
 * its own update back while the shell's is pending (ADR-0134): one update at a
 * time, and the install the card offers carries a newer web build with it.
 * Absent token (a browser, or a shell built before any of this) reads as "no
 * shell update pending", which leaves the web take working everywhere else.
 *
 * The account row reads this channel too (ADR-0280). It used to keep its own
 * copy of the answer, which is why it could hang on a request with no deadline,
 * fetch the manifest a second time, and say «أنت على أحدث إصدار» for a release
 * the rollout had not handed it yet. The channel is one state machine and the
 * row is a view of it through `useSyncExternalStore`: [ShellUpdateSnapshot] is
 * everything a surface needs, and [checkShellUpdate] is the only thing that
 * reads the manifest.
 */

export { SHELL_MANIFEST_PATH, SHELL_USER_AGENT_TOKEN };
export { shellVersionFromUserAgent, shellVersionNameFromUserAgent };

/** The published APK, as the manifest beside the site describes it. */
export interface ShellManifest {
  versionCode: number;
  versionName: string | null;
  /** https URL of the newest APK, or null when the manifest names no usable one. */
  apkUrl: string | null;
  minSupportedVersionCode: number;
  /** Percentage of devices a staged release is offered to; absent is 100. */
  rollout: number;
  /** The Arabic sentence the release cut wrote for a user, or null. */
  notes: string | null;
  /** The published APK's size in bytes, or 0 when the manifest names none. */
  sizeBytes: number;
  /** The day the release cut published it (`YYYY-MM-DD`), or null. */
  releasedAt: string | null;
}

/**
 * Why a manifest could not be read. The row says something different for the
 * first two, and the rest share one sentence because a user cannot act on the
 * difference between a 404 and a body that is not JSON.
 */
export type ShellReadFailure = 'offline' | 'timeout' | 'http' | 'parse' | 'network';

export type ShellReadResult =
  { ok: true; manifest: ShellManifest } | { ok: false; reason: ShellReadFailure };

/**
 * What the channel can say, as one value. `waiting` is the honest answer for a
 * newer APK that is not on offer here: a staged rollout this device is not in
 * yet, or a manifest whose URL the shell would refuse. Saying «current» there
 * would claim a comparison the counter did not make.
 */
export type ShellCheckStatus =
  'unknown' | 'checking' | 'current' | 'waiting' | 'available' | 'failed';

/** `version` is the shell that cannot name its own version; no read happened. */
export type ShellCheckFailure = 'version' | ShellReadFailure;

export interface ShellUpdateSnapshot {
  status: ShellCheckStatus;
  installedCode: number | null;
  installedName: string | null;
  /** The manifest the answer came from, so a row can show its size and note. */
  latest: ShellManifest | null;
  /** When a *successful* read answered, for the row's «آخر تحقّق». */
  checkedAt: number | null;
  failure: ShellCheckFailure | null;
  /**
   * A newer APK the page may act on, which is the one question the load's web
   * take asks (ADR-0134). A floor counts: the site refuses that build's routes.
   */
  updatePending: boolean;
}

/** Nothing known yet, which is also the truth in a browser. */
export const SHELL_UPDATE_IDLE: ShellUpdateSnapshot = {
  status: 'unknown',
  installedCode: null,
  installedName: null,
  latest: null,
  checkedAt: null,
  failure: null,
  updatePending: false,
};

/** A response that never arrives is an answer the row has to give, not wait on. */
const SHELL_FETCH_TIMEOUT_MS = 8_000;

/** How long a read is trusted before a returning document asks again. */
const SHELL_RECHECK_MS = 5 * 60_000;

const asCode = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) ? value : 0;

/** A rollout outside 0–100 is not a percentage; absent means a full release. */
function rolloutOf(value: unknown): number {
  if (value === undefined || value === null) return 100;
  const rollout = asCode(value);
  if (rollout < 0 || rollout > 100) return 100;
  return rollout;
}

/** Reads a manifest body defensively: anything unreadable is simply absent. */
export function toShellManifest(value: unknown): ShellManifest {
  const record = (value ?? {}) as Record<string, unknown>;
  const apkUrl = typeof record.apkUrl === 'string' ? record.apkUrl.trim() : '';
  const versionName = typeof record.versionName === 'string' ? record.versionName.trim() : '';
  const notes = typeof record.notes === 'string' ? record.notes.trim() : '';
  const releasedAt = typeof record.releasedAt === 'string' ? record.releasedAt.trim() : '';

  return {
    versionCode: asCode(record.versionCode),
    versionName: versionName || null,
    // Only https: this URL becomes a link a visitor is asked to install from.
    apkUrl: apkUrl.startsWith('https://') ? apkUrl : null,
    minSupportedVersionCode: asCode(record.minSupportedVersionCode),
    rollout: rolloutOf(record.rollout),
    notes: notes || null,
    sizeBytes: Math.max(0, asCode(record.sizeBytes)),
    releasedAt: releasedAt || null,
  };
}

/**
 * The size the app shows beside an update, in binary megabytes (`17.5`), with a
 * whole number left whole. Mirrors `ShellUpdate.formatSize` so the page and the
 * card cannot describe the same download two ways (ADR-0280).
 */
export function formatShellSize(bytes: number): string {
  const mebibytes = (Math.max(0, bytes) / 1024 / 1024).toFixed(1);
  return `${mebibytes.endsWith('.0') ? mebibytes.slice(0, -2) : mebibytes} م.ب`;
}

/**
 * «الآن», «قبل 3 دقائق», «قبل ساعتين» — the row's freshness label.
 *
 * Hand-written rather than `Intl.RelativeTimeFormat`: the Arabic locale's
 * default numbering system renders Arabic-Indic digits, and the repository's
 * digits are ASCII everywhere.
 */
export function shellCheckedAgo(checkedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - checkedAt) / 60_000));
  if (minutes < 1) return 'الآن';
  if (minutes === 1) return 'قبل دقيقة';
  if (minutes === 2) return 'قبل دقيقتين';
  if (minutes <= 10) return `قبل ${minutes} دقائق`;
  if (minutes < 60) return `قبل ${minutes} دقيقة`;

  const hours = Math.floor(minutes / 60);
  if (hours === 1) return 'قبل ساعة';
  if (hours === 2) return 'قبل ساعتين';
  if (hours <= 10) return `قبل ${hours} ساعات`;
  return `قبل ${hours} ساعة`;
}

export interface ShellReadOptions {
  fetchImpl?: typeof fetch;
  manifestPath?: string;
  /** Overridable so a test can answer the timeout without waiting eight seconds. */
  timeoutMs?: number;
  /** The browser's own answer, or a test's; absent reads `navigator.onLine`. */
  online?: boolean;
}

/**
 * The one read of the published manifest, with a deadline. Null used to be the
 * only failure a caller could see, which turned a hung socket into a row that
 * waited forever; a reason lets the row tell "no connection" from "the site
 * answered badly" without inventing either.
 */
export async function readShellManifest({
  fetchImpl = fetch,
  manifestPath = SHELL_MANIFEST_PATH,
  timeoutMs = SHELL_FETCH_TIMEOUT_MS,
  online,
}: ShellReadOptions = {}): Promise<ShellReadResult> {
  const isOnline = online ?? (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!isOnline) return { ok: false, reason: 'offline' };

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (controller) timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Never from a cache: a stale manifest would keep the page quiet about an
    // update the shell is not actually offering.
    const response = await fetchImpl(transportUrl(manifestPath), {
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return { ok: false, reason: 'http' };

    const manifest = toShellManifest(await response.json());
    // A body with no counter is not an answer: silence must never read as current.
    if (manifest.versionCode <= 0) return { ok: false, reason: 'parse' };
    return { ok: true, manifest };
  } catch (error) {
    if (controller?.signal.aborted) {
      logger.warn('Shell update manifest timed out', { error: String(error) });
      return { ok: false, reason: 'timeout' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, reason: 'offline' };
    }
    logger.warn('Shell update manifest unreadable', { error: String(error) });
    return { ok: false, reason: 'network' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * The published manifest, for a surface that only needs the APK link — the
 * browser's install row. The update row reads [readShellManifest] instead,
 * because it also has to say why a read failed.
 */
export async function fetchShellManifest(
  options: ShellReadOptions = {}
): Promise<ShellManifest | null> {
  const result = await readShellManifest(options);
  return result.ok ? result.manifest : null;
}

/**
 * The decision, from the manifest and the shell's own version.
 *
 * - A floor is absolute: the site answers that build's routes with `426`, so it
 *   is offered the card even when the rollout has not reached it.
 * - A newer APK below 100% is `waiting`: the page does not know this device's
 *   cohort, and a release the native prompt has not offered yet is not one the
 *   page may announce (ADR-0043).
 * - An APK the shell would refuse (no usable URL) is also `waiting`: a card
 *   with nothing to install is not an offer, and the safe direction is silence.
 * - Anything else is `current`, and a manifest that cannot be read never reaches
 *   this function's "current" branch — the caller has already called it failed.
 */
export function toShellUpdateSnapshot(
  manifest: ShellManifest | null,
  installedCode: number | null,
  installedName: string | null,
  checkedAt: number | null = null
): ShellUpdateSnapshot {
  if (installedCode === null || manifest === null) {
    return { ...SHELL_UPDATE_IDLE, installedCode, installedName };
  }

  const behindFloor = manifest.minSupportedVersionCode > installedCode;
  const newer = manifest.versionCode > installedCode;
  const installable = manifest.apkUrl !== null;

  let status: ShellCheckStatus;
  if (behindFloor) status = installable ? 'available' : 'waiting';
  else if (newer) status = installable && manifest.rollout >= 100 ? 'available' : 'waiting';
  else status = 'current';

  return {
    status,
    installedCode,
    installedName,
    latest: manifest,
    checkedAt,
    failure: null,
    updatePending: status === 'available',
  };
}

let snapshot: ShellUpdateSnapshot = SHELL_UPDATE_IDLE;
let lastAttemptAt = 0;
let inFlight: Promise<ShellUpdateSnapshot> | null = null;
const listeners = new Set<() => void>();

/** Field comparison, because every read builds a new manifest object. */
function sameManifest(a: ShellManifest | null, b: ShellManifest | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.versionCode === b.versionCode &&
    a.versionName === b.versionName &&
    a.apkUrl === b.apkUrl &&
    a.minSupportedVersionCode === b.minSupportedVersionCode &&
    a.rollout === b.rollout &&
    a.notes === b.notes &&
    a.sizeBytes === b.sizeBytes &&
    a.releasedAt === b.releasedAt
  );
}

function publish(next: ShellUpdateSnapshot): void {
  const changed =
    next.status !== snapshot.status ||
    next.installedCode !== snapshot.installedCode ||
    next.installedName !== snapshot.installedName ||
    next.checkedAt !== snapshot.checkedAt ||
    next.failure !== snapshot.failure ||
    next.updatePending !== snapshot.updatePending ||
    !sameManifest(next.latest, snapshot.latest);
  if (!changed) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Current snapshot, for `useSyncExternalStore`. */
export function getShellUpdateState(): ShellUpdateSnapshot {
  return snapshot;
}

export function subscribeShellUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface ShellCheckOptions extends ShellReadOptions {
  force?: boolean;
  userAgent?: string;
  /** Overridable so tests can name the moment a read happened. */
  now?: number;
}

/**
 * Reads the manifest once and publishes the answer.
 *
 * A non-forced call is what a mount or a returning document makes: it is a no-op
 * while the last attempt is fresh, shares the in-flight read, and never turns a
 * browser into an update state. A forced call is a gesture, so a shell that
 * cannot name its own version gets the one honest answer — a failed check —
 * instead of the silence a load uses.
 *
 * Sharing `inFlight` is what stops the account row and the load's web take from
 * reading the same manifest twice for the same bit (ADR-0280).
 */
export async function checkShellUpdate({
  force = false,
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  fetchImpl = fetch,
  manifestPath = SHELL_MANIFEST_PATH,
  timeoutMs = SHELL_FETCH_TIMEOUT_MS,
  online,
  now = Date.now(),
}: ShellCheckOptions = {}): Promise<ShellUpdateSnapshot> {
  if (inFlight) return inFlight;
  if (!force && snapshot.status !== 'unknown' && now - lastAttemptAt < SHELL_RECHECK_MS) {
    return snapshot;
  }

  const installedCode = shellVersionFromUserAgent(userAgent);
  const installedName = shellVersionNameFromUserAgent(userAgent);

  if (installedCode === null && !force) {
    publish(SHELL_UPDATE_IDLE);
    return snapshot;
  }

  lastAttemptAt = now;
  publish({ ...snapshot, status: 'checking', installedCode, installedName, failure: null });

  const run = (async (): Promise<ShellUpdateSnapshot> => {
    if (installedCode === null) {
      const failed: ShellUpdateSnapshot = {
        ...SHELL_UPDATE_IDLE,
        status: 'failed',
        installedName,
        failure: 'version',
      };
      publish(failed);
      return failed;
    }

    const result = await readShellManifest({ fetchImpl, manifestPath, timeoutMs, online });
    // A connection that is not there is not a fresh answer: the next online or
    // visibility event should be allowed to ask again at once.
    if (!result.ok && result.reason === 'offline') lastAttemptAt = now - SHELL_RECHECK_MS;
    const next: ShellUpdateSnapshot = result.ok
      ? toShellUpdateSnapshot(result.manifest, installedCode, installedName, now)
      : {
          ...toShellUpdateSnapshot(null, installedCode, installedName),
          status: 'failed',
          failure: result.reason,
        };
    publish(next);
    return next;
  })();

  inFlight = run.finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** The explicit read, kept for the tests and the load path's naming. */
export async function refreshShellUpdate(
  options: Omit<ShellCheckOptions, 'force'> = {}
): Promise<void> {
  await checkShellUpdate({ ...options, force: true });
}

/**
 * The manifest read, shared by everything that needs the answer in this
 * document. The load's update take asks the same question as the account row,
 * and asking twice would be two requests for one bit.
 */
export function loadShellUpdate(): Promise<void> {
  return checkShellUpdate({ force: false }).then(() => undefined);
}

/**
 * What the page does with the channel: look once per document, so anything that
 * has to stand down for the shell's own update card knows whether to. Returns a
 * disposer for symmetry with the worker watcher, though there is nothing to
 * detach yet.
 */
export function observeShellUpdate(): () => void {
  void loadShellUpdate();
  return () => {};
}

type ShellUpdateBridgeGlobal = {
  required?: (code: number) => void;
  offer?: () => void;
};

/**
 * Hands a typed `426` to the shell's own update dialog (#503).
 *
 * The server can only speak HTTP: when an owned API refuses an app below the
 * supported floor, the page is the half that can reach the native prompt. The
 * interface is a plain `addJavascriptInterface` object rather than a Capacitor
 * plugin for the same reason the sync bridge is (ADR-0043): the bridge is not
 * reliably injected on the WebViews the shell still meets, while a native object
 * added to the WebView is. A browser has no such object and keeps the ordinary
 * error the caller throws.
 */
export function requestAppUpdate(minimumVersionCode = 0): boolean {
  const shell = (globalThis as { RoyShellUpdate?: ShellUpdateBridgeGlobal }).RoyShellUpdate;
  if (typeof shell?.required !== 'function') return false;

  try {
    shell.required(
      Number.isInteger(minimumVersionCode) && minimumVersionCode > 0 ? minimumVersionCode : 0
    );
    return true;
  } catch (error) {
    logger.warn('Failed to ask the shell to show its update card', { error: String(error) });
    return false;
  }
}

/**
 * Asks the shell for the dismissable update offer it already knows about (#503).
 *
 * This carries no floor and no APK details: the shell re-reads its own manifest
 * and draws the offer, so a page can neither turn an offer into a forced update
 * nor hand the installer a URL of its choosing. A browser — or a WebView whose
 * injected interface this old, has never heard of `offer()` — gets `false`, and
 * the caller keeps its inline notice.
 */
export function requestAppUpdateOffer(): boolean {
  const shell = (globalThis as { RoyShellUpdate?: ShellUpdateBridgeGlobal }).RoyShellUpdate;
  if (typeof shell?.offer !== 'function') return false;

  try {
    shell.offer();
    return true;
  } catch (error) {
    logger.warn('Failed to ask the shell for the update offer', { error: String(error) });
    return false;
  }
}
