'use client';

/**
 * Each route's last state, as the app target saw it.
 *
 * The diagnostics screen has to answer "did this route paint, ask for a
 * connection, or never open?" for every pattern in the manifest. A state is
 * written by the document that handled the route and read here; in phase 1 only
 * the diagnostics document exists, so the list is honest about what has not
 * opened yet rather than guessing.
 *
 * One bounded `localStorage` record, keyed by pattern. It is not telemetry: no
 * route state leaves the device, because the launch report's contract promises
 * nothing that names a page (ADR-0284).
 */

export type NativeRouteState = 'painted' | 'needs-connection' | 'unavailable';

export interface RouteStateRecord {
  pattern: string;
  state: NativeRouteState;
  /** When the state was recorded, for "how long ago" on the screen. */
  at: number;
}

const STORAGE_KEY = 'roya:route-state';
/** Enough for every bundled pattern, so a long session never drops one quietly. */
const MAX_RECORDS = 64;
const STATES: readonly NativeRouteState[] = ['painted', 'needs-connection', 'unavailable'];

function browserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is RouteStateRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Partial<RouteStateRecord>;
  return (
    typeof record.pattern === 'string' &&
    record.pattern.startsWith('/') &&
    typeof record.at === 'number' &&
    STATES.includes(record.state as NativeRouteState)
  );
}

/** The recorded states, keyed by pattern. A corrupt record reads as empty. */
export function readRouteStates(
  storage: Storage | null = browserStorage()
): Record<string, RouteStateRecord> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    const states: Record<string, RouteStateRecord> = {};
    for (const value of Object.values(parsed)) {
      if (isRecord(value)) states[value.pattern] = value;
    }
    return states;
  } catch {
    return {};
  }
}

/**
 * Records one route's state. Called by the document that handled the route, so
 * the latest visit wins; the oldest record is dropped once the list is full.
 */
export function recordRouteState(
  pattern: string,
  state: NativeRouteState,
  at = Date.now(),
  storage: Storage | null = browserStorage()
): void {
  if (!pattern.startsWith('/') || !STATES.includes(state)) return;

  const states = readRouteStates(storage);
  states[pattern] = { pattern, state, at };

  const records = Object.values(states);
  if (records.length > MAX_RECORDS) {
    records.sort((left, right) => left.at - right.at);
    for (const dropped of records.slice(0, records.length - MAX_RECORDS)) {
      delete states[dropped.pattern];
    }
  }

  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(states));
  } catch {
    // A full or refused store keeps the previous record; the screen says "never
    // opened" rather than failing.
  }
}
