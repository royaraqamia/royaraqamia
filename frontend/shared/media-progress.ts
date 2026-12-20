/**
 * Remembering where a member got to in a piece of media.
 *
 * One small localStorage record per attachment/video id: the last position,
 * the clip duration, and whether it was finished. Entries are bounded so a
 * long-lived browser profile never grows without end, and every storage call
 * is guarded because a private window or a full quota must only lose the
 * convenience, never break playback.
 */
export interface MediaProgress {
  positionMs: number;
  durationMs: number;
  completed: boolean;
  updatedAt: number;
}

const STORAGE_KEY = 'roy.media-progress.v1';
const MAX_ENTRIES = 150;
const MIN_RESUME_MS = 3_000;
const END_TOLERANCE_MS = 3_000;
const COMPLETE_RATIO = 0.95;

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Components showing a played badge or resume state listen for writes. */
export function subscribeMediaProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function finiteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function readStore(): Record<string, MediaProgress> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const store: Record<string, MediaProgress> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const item = value as Partial<MediaProgress>;
      store[key] = {
        positionMs: finiteNonNegative(item.positionMs),
        durationMs: finiteNonNegative(item.durationMs),
        completed: item.completed === true,
        updatedAt: finiteNonNegative(item.updatedAt),
      };
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, MediaProgress>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // A private window or full quota loses the memory, not the playback.
  }
  notify();
}

function prune(store: Record<string, MediaProgress>): void {
  const keys = Object.keys(store);
  if (keys.length <= MAX_ENTRIES) return;
  keys
    .sort((first, second) => (store[first]?.updatedAt ?? 0) - (store[second]?.updatedAt ?? 0))
    .slice(0, keys.length - MAX_ENTRIES)
    .forEach((key) => {
      delete store[key];
    });
}

export function readMediaProgress(id: string): MediaProgress | null {
  if (!id) return null;
  return readStore()[id] ?? null;
}

export function writeMediaProgress(
  id: string,
  progress: Omit<MediaProgress, 'updatedAt'> & { updatedAt?: number }
): MediaProgress {
  const record: MediaProgress = {
    positionMs: finiteNonNegative(progress.positionMs),
    durationMs: finiteNonNegative(progress.durationMs),
    completed: progress.completed === true,
    updatedAt: progress.updatedAt ?? Date.now(),
  };
  if (!id) return record;
  const store = readStore();
  store[id] = record;
  prune(store);
  writeStore(store);
  return record;
}

/**
 * Record a playback sample. Reaching the last few seconds marks the clip
 * completed and clears the stored position so the next open starts fresh.
 */
export function saveMediaPosition(
  id: string,
  positionMs: number,
  durationMs: number
): MediaProgress {
  const duration = finiteNonNegative(durationMs);
  const position = finiteNonNegative(positionMs);
  const completed =
    duration > 0 &&
    (position / duration >= COMPLETE_RATIO || position >= duration - END_TOLERANCE_MS);
  return writeMediaProgress(id, {
    positionMs: completed ? 0 : position,
    durationMs: duration,
    completed,
  });
}

/** Where playback should start for a saved clip, or 0 for a fresh/completed one. */
export function resumePositionMs(progress: MediaProgress | null, durationMs: number): number {
  if (!progress || progress.completed) return 0;
  if (progress.positionMs < MIN_RESUME_MS) return 0;
  const duration = finiteNonNegative(durationMs);
  if (duration > 0 && progress.positionMs >= duration - END_TOLERANCE_MS) return 0;
  return progress.positionMs;
}

export function clearMediaProgress(id: string): void {
  if (!id) return;
  const store = readStore();
  if (!(id in store)) return;
  delete store[id];
  writeStore(store);
}

/**
 * Explicit played/unplayed toggle. Marking a clip unplayed rewinds it to the
 * start; marking it played records completion and clears its resume point.
 */
export function markMediaPlayed(id: string, played: boolean): MediaProgress {
  const existing = readMediaProgress(id);
  return writeMediaProgress(id, {
    positionMs: 0,
    durationMs: existing?.durationMs ?? 0,
    completed: played,
  });
}

/** Tests only: empty the record store. */
export function resetMediaProgress(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to reset when storage is unavailable.
  }
  notify();
}
