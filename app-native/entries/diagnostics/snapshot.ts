'use client';

import manifestJson from '../../routes.json';
import { isBundledOrigin, type NativeManifest } from '@/shared/contracts/app-native';
import { GUEST_IDENTITY, readPersistedIdentity } from '@/frontend/shared/local-store/identity';
import {
  readDeviceMigrationStatus,
  type DeviceMigrationStatus,
} from '@/frontend/shared/local-store/migration-bridge';
import {
  readCacheTelemetry,
  type ReadCachePaint,
  type ReadCacheTier,
} from '@/frontend/shared/read-cache-telemetry';
import { readDurableUsage, type ReadCacheUsage } from '@/frontend/state/cached-read/store';
import {
  EMPTY_READ_CACHE_PURGE_STATE,
  parseReadCachePurgeState,
  type ReadCachePurgeState,
} from '@/frontend/state/cached-read/legacy-purge';
import { readOutboxDepth, type OutboxDepth } from './outbox';
import { readRouteStates, type NativeRouteState } from '../../route-state';

/**
 * Everything the diagnostics screen draws, collected in one place: the launch's
 * own spans, the read cache's first paint and durable usage, the outbox depth,
 * every bundled route's last state, and the origin of each navigation the shell
 * recorded (#2508).
 *
 * The beacon only ever carries the aggregate half (the launch report's fields);
 * the route list, the outbox names and the navigation origins stay on the
 * screen, because the contract promises no page and no member in a permanent
 * table (ADR-0284). The owner's #2508 correction makes this on-device report
 * the place that names each navigation's origin.
 */

const manifest = manifestJson as NativeManifest;

export const NATIVE_MANIFEST = manifest;

export interface DiagnosticMark {
  name: string;
  atMs: number;
}

export interface LaunchFacts {
  /** The navigation entry's worker start; null when the browser has no entry. */
  workerStart: number | null;
  ledByWorker: boolean;
  localOrigin: boolean;
  cold: boolean;
  /** The document's own transfer size, which is what makes a launch cold. */
  transferSize: number;
  /** Response end, DOMContentLoaded and load, from `timeOrigin`. */
  documentMs: number;
  commitMs: number;
  loadMs: number | null;
  /** When this document painted its own screen, from `timeOrigin`. */
  paintedMs: number;
  marks: DiagnosticMark[];
}

export interface CacheFacts {
  paints: Record<ReadCacheTier, number>;
  misses: number;
  last: ReadCachePaint | null;
  durable: ReadCacheUsage | null;
}

export interface RouteFacts {
  pattern: string;
  draws: string;
  state: NativeRouteState | null;
  at: number | null;
}

export type BundleSource = 'installed' | 'apk' | 'unknown';

export interface BundleFacts {
  version: string | null;
  source: BundleSource;
  pending: string | null;
}

/** One non-secret session coordinator event, persisted by the native side. */
export interface SessionDiagnosticFact {
  at: number;
  operation: string;
  caller: string;
  result: string;
  source: string;
  network: boolean;
  durationMs: number;
  powerSave: boolean;
  liveDocumentOwner: boolean;
  detail: string | null;
}

export interface SessionFacts {
  events: SessionDiagnosticFact[];
}

export interface DiagnosticsSnapshot {
  collectedAt: number;
  launch: LaunchFacts;
  cache: CacheFacts;
  outbox: OutboxDepth;
  routes: RouteFacts[];
  /** The origin of each navigation the shell recorded, oldest first (#2508). */
  navigationOrigins: string[];
  /** Which manifest bundle the shell is running (#2511). */
  bundle: BundleFacts;
  /** The one-time origin migration's state (#2514). */
  migration: DeviceMigrationStatus;
  /** The one-time legacy read-cache purge's state (#2584). */
  readCachePurge: ReadCachePurgeState;
  /** The session coordinator's bounded restore/refresh trail. */
  session: SessionFacts;
}

/** The shell bridge methods the diagnostics screen reads (#2508, #2511). */
interface ShellNavigationBridge {
  navigationOrigins?: () => string;
}

interface ShellBundleBridge {
  runningBundle?: () => string;
}

interface ShellMigrationBridge {
  status?: () => string;
}

interface ShellReadCacheBridge {
  purgeStatus?: () => string;
}

interface ShellAuthBridge {
  diagnostics?: () => string;
}

/**
 * The stored navigation origins, or the current document's own origin when the
 * shell bridge is absent (the browser, a test) — corrupt JSON is not evidence.
 */
export function readNavigationOrigins(
  raw: string | null | undefined,
  fallbackOrigin?: string
): string[] {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const origins = parsed.filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0
        );
        if (origins.length > 0) return origins;
      }
    } catch {
      // Fall through to the current document's origin rather than throwing.
    }
  }
  return fallbackOrigin ? [fallbackOrigin] : [];
}

/** Reads the shell's running-bundle answer; absence is unknown, never a guess. */
export function readBundleFacts(raw: string | null | undefined): BundleFacts {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const value = parsed as { version?: unknown; source?: unknown; pending?: unknown };
        const version =
          typeof value.version === 'string' && value.version.trim().length > 0
            ? value.version.trim()
            : null;
        const pending =
          typeof value.pending === 'string' && value.pending.trim().length > 0
            ? value.pending.trim()
            : null;
        const source =
          value.source === 'installed' || value.source === 'apk' ? value.source : 'unknown';
        return { version, source, pending };
      }
    } catch {
      // Fall through to the unknown answer rather than throwing the report.
    }
  }
  return { version: null, source: 'unknown', pending: null };
}

/** Reads the session coordinator's persisted non-secret trail; bad rows are dropped. */
export function readSessionFacts(raw: string | null | undefined): SessionFacts {
  if (!raw) return { events: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { events: [] };
    const events: SessionDiagnosticFact[] = [];
    for (const value of parsed) {
      if (typeof value !== 'object' || value === null) continue;
      const row = value as Record<string, unknown>;
      if (
        typeof row.operation !== 'string' ||
        typeof row.caller !== 'string' ||
        typeof row.result !== 'string' ||
        typeof row.source !== 'string'
      ) {
        continue;
      }
      events.push({
        at: typeof row.at === 'number' && Number.isFinite(row.at) ? row.at : 0,
        operation: row.operation,
        caller: row.caller,
        result: row.result,
        source: row.source,
        network: row.network === true,
        durationMs:
          typeof row.durationMs === 'number' && Number.isFinite(row.durationMs)
            ? Math.max(0, Math.round(row.durationMs))
            : 0,
        powerSave: row.powerSave === true,
        liveDocumentOwner: row.liveDocumentOwner === true,
        detail: typeof row.detail === 'string' && row.detail.trim().length > 0 ? row.detail : null,
      });
    }
    return { events };
  } catch {
    return { events: [] };
  }
}

/** The slice of `Performance` this module reads, so a test can hand in one. */
export interface DiagnosticsPerformance {
  getEntriesByType(
    type: 'navigation' | 'mark' | 'measure'
  ): Array<{ name?: string; startTime?: number }>;
  now?(): number;
}

interface NavigationLike {
  workerStart?: number;
  transferSize?: number;
  type?: string;
  responseEnd?: number;
  domContentLoadedEventEnd?: number;
  loadEventEnd?: number;
}

const MARK_PREFIX = 'roya:';

function round(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/**
 * The launch, as the navigation entry and the page's own marks describe it
 * (ADR-0284). `workerStart` is reported as the entry gives it: `0` means no
 * worker answered, which is what the crossing row needs to know.
 */
export function readLaunchFacts(
  entries: NavigationLike | null,
  origin: string,
  marks: DiagnosticMark[],
  paintedMs = 0
): LaunchFacts {
  const workerStart =
    typeof entries?.workerStart === 'number' && Number.isInteger(entries.workerStart)
      ? Math.max(0, entries.workerStart)
      : null;
  const transferSize = round(entries?.transferSize);
  const type = entries?.type;
  // No entry is reported cold, the same conservative reading `detectColdLaunch`
  // takes: a launch nobody measured did not have a cache to measure it from.
  const cold =
    entries === null
      ? true
      : type === 'reload' || type === 'back_forward'
        ? false
        : transferSize !== 0;

  return {
    workerStart,
    ledByWorker: workerStart !== null && workerStart > 0,
    localOrigin: isBundledOrigin(origin),
    cold,
    transferSize,
    documentMs: round(entries?.responseEnd),
    commitMs: round(entries?.domContentLoadedEventEnd),
    loadMs: entries?.loadEventEnd ? round(entries.loadEventEnd) : null,
    paintedMs: round(paintedMs),
    marks,
  };
}

/** The `roya:*` marks this launch left, in the order the timeline holds them. */
export function readMarks(
  performance: DiagnosticsPerformance | undefined = globalThis.performance as
    DiagnosticsPerformance | undefined
): DiagnosticMark[] {
  if (!performance || typeof performance.getEntriesByType !== 'function') return [];
  return performance
    .getEntriesByType('mark')
    .filter((entry) => typeof entry.name === 'string' && entry.name.startsWith(MARK_PREFIX))
    .map((entry) => ({ name: entry.name ?? '', atMs: round(entry.startTime) }));
}

function navigationEntry(performance: DiagnosticsPerformance | undefined): NavigationLike | null {
  if (!performance || typeof performance.getEntriesByType !== 'function') return null;
  const [entry] = performance.getEntriesByType('navigation');
  return (entry as NavigationLike | undefined) ?? null;
}

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export interface CollectDeps {
  performance?: DiagnosticsPerformance;
  origin?: string;
  now?: () => number;
  factory?: IDBFactory;
  storage?: Storage | null;
  /** Overrides the document's own paint time; a test states it instead of waiting. */
  paintedMs?: number;
  /** Overrides the shell bridge's navigation log; a test states it instead. */
  navigationLog?: () => string;
  /** Overrides the shell bridge's running-bundle answer; a test states it instead. */
  bundleInfo?: () => string;
  /** Overrides the shell bridge's migration status; a test states it instead. */
  migrationInfo?: () => string;
  /** Overrides the shell bridge's legacy read-cache purge status; a test states it instead. */
  purgeInfo?: () => string;
  /** Overrides the shell bridge's session diagnostic trail; a test states it instead. */
  sessionInfo?: () => string;
}

/**
 * One reading of the device. Every dependency is injectable so the screen's own
 * tests can describe a device instead of needing one.
 */
export async function collectDiagnostics(deps: CollectDeps = {}): Promise<DiagnosticsSnapshot> {
  const performance =
    deps.performance ?? (globalThis.performance as DiagnosticsPerformance | undefined);
  const origin = deps.origin ?? (typeof location === 'undefined' ? '' : location.origin);
  const now = deps.now ?? Date.now;
  const paintedMs =
    deps.paintedMs ?? (typeof performance?.now === 'function' ? performance.now() : 0);
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const telemetry = readCacheTelemetry();

  const identity = readPersistedIdentity(storage) ?? GUEST_IDENTITY;
  const [durable, outbox] = await Promise.all([
    readDurableUsage(identity, deps.factory).catch(() => null),
    readOutboxDepth(deps.factory),
  ]);
  const recorded = readRouteStates(storage);
  let rawOrigins: string | null;
  try {
    rawOrigins = deps.navigationLog
      ? deps.navigationLog()
      : ((
          globalThis as { RoyShellPerf?: ShellNavigationBridge }
        ).RoyShellPerf?.navigationOrigins?.() ?? null);
  } catch {
    rawOrigins = null;
  }
  let rawBundle: string | null;
  try {
    rawBundle = deps.bundleInfo
      ? deps.bundleInfo()
      : ((globalThis as { RoyShellPerf?: ShellBundleBridge }).RoyShellPerf?.runningBundle?.() ??
        null);
  } catch {
    rawBundle = null;
  }
  let rawMigration: string | null;
  try {
    rawMigration = deps.migrationInfo
      ? deps.migrationInfo()
      : ((
          globalThis as { RoyShellMigration?: ShellMigrationBridge }
        ).RoyShellMigration?.status?.() ?? null);
  } catch {
    rawMigration = null;
  }
  let rawPurge: string | null;
  try {
    rawPurge = deps.purgeInfo
      ? deps.purgeInfo()
      : ((
          globalThis as { RoyShellReadCache?: ShellReadCacheBridge }
        ).RoyShellReadCache?.purgeStatus?.() ?? null);
  } catch {
    rawPurge = null;
  }
  let rawSession: string | null;
  try {
    rawSession = deps.sessionInfo
      ? deps.sessionInfo()
      : ((globalThis as { RoyShellAuth?: ShellAuthBridge }).RoyShellAuth?.diagnostics?.() ?? null);
  } catch {
    rawSession = null;
  }

  return {
    collectedAt: now(),
    launch: readLaunchFacts(
      navigationEntry(performance),
      origin,
      readMarks(performance),
      paintedMs
    ),
    cache: {
      paints: telemetry.paints,
      misses: telemetry.misses,
      last: telemetry.last,
      durable,
    },
    outbox,
    routes: manifest.bundled.map((route) => {
      const record = recorded[route.pattern];
      return {
        pattern: route.pattern,
        draws: route.draws,
        state: record?.state ?? null,
        at: record?.at ?? null,
      };
    }),
    navigationOrigins: readNavigationOrigins(rawOrigins, origin),
    bundle: readBundleFacts(rawBundle),
    migration: readDeviceMigrationStatus(rawMigration),
    readCachePurge: rawPurge
      ? parseReadCachePurgeState(rawPurge)
      : { ...EMPTY_READ_CACHE_PURGE_STATE },
    session: readSessionFacts(rawSession),
  };
}
