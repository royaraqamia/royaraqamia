/**
 * The Outbox (ADR-0029): ordered, replayable intents that carry a write to the
 * server after the Local Store has already applied it locally.
 *
 * An entry is the durable record of "the user meant this"; it is removed only
 * once the server has accepted the replay, so a crash, a reload or a service
 * worker restart can never lose a write. Entries that fail permanently are kept
 * as `failed` (surfaced to the user), never dropped — and, since #1653, they do
 * not stay there forever: a refused intent retires to `dead` after
 * {@link DEAD_AFTER_MS}, is still shown and still retryable, and is discarded
 * after {@link DISCARD_AFTER_MS}. That is the only path that removes a row the
 * server never accepted (ADR-0273).
 */
export type OutboxStatus = 'pending' | 'failed' | 'dead';

/** One page of the queue: `seq > after`, at most `limit` rows. */
export interface OutboxPage {
  after?: number;
  limit?: number;
}

export interface OutboxEntry<TPayload = unknown> {
  /**
   * Monotonic insertion key assigned by IndexedDB (`autoIncrement`). This is
   * the strict replay order: UUIDv7 is only time-ordered to the millisecond, so
   * writes made within the same tick would otherwise replay in random order.
   */
  seq: number;
  /** Client-minted UUIDv7, for traceability in logs and payloads. */
  id: string;
  /** Owned entity the intent targets, e.g. `habit` | `habit_log` | `backup`. */
  entity: string;
  /** Replay discriminator, e.g. `habit.create` | `log.toggle`. */
  type: string;
  /** Body handed to the transport when replaying. */
  payload: TPayload;
  createdAt: number;
  attempts: number;
  status: OutboxStatus;
  lastError: string | null;
  /** Epoch ms before which a retry must not run (exponential backoff). */
  nextAttemptAt: number;
}

/** An entry as authored by a writer; `seq` is assigned by the store on insert. */
export type NewOutboxEntry<TPayload = unknown> = Omit<OutboxEntry<TPayload>, 'seq'>;

export const OUTBOX_STORE = 'outbox';

export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_MAX_MS = 5 * 60 * 1_000;

/** How long a refused intent stays `failed` before retiring to `dead` (#1653). */
export const DEAD_AFTER_MS = 30 * 24 * 60 * 60 * 1_000;

/** How long a dead intent is kept, payload and all, before retention discards it. */
export const DISCARD_AFTER_MS = 90 * 24 * 60 * 60 * 1_000;

/** How many intents one drain reads at a time. */
export const PAGE_SIZE = 50;

/**
 * How many `pending` intents a store may hold before a new write is refused
 * before it is written (#2446).
 *
 * The Outbox exists so a write is never lost, which means it also cannot grow
 * without a bound: a queue that a month offline filled is a queue nobody can
 * deliver in a reconnect. Four drain pages is the bound — a full queue still
 * drains in four round trips, and the queue is the highest-volume writer's
 * (a chat day), not the lowest's.
 *
 * Only `pending` counts: a `failed` intent waits for a person, and a `dead` one
 * is already terminal (ADR-0273), so neither is work a drain still owes.
 *
 * The value is pinned by `shared/fixtures/offline-writes/habitflow.json`
 * (`limits.maxPending`), which both clients run.
 */
export const MAX_PENDING = 200;

/**
 * Whether a write may be admitted with this many `pending` intents already in
 * the store. The refusal happens *before* the row is written, so a refused write
 * leaves neither the row nor its intent — the lost write the Outbox prevents.
 */
export function admitsWrite(pending: number): boolean {
  return pending < MAX_PENDING;
}

/**
 * Exponential backoff with full jitter (ADR-0029): the cap keeps a long-offline
 * device from hammering the server on reconnect, the jitter keeps many devices
 * from retrying in lockstep.
 */
export function backoffDelay(attempts: number, random: () => number = Math.random): number {
  const exponent = Math.max(0, attempts - 1);
  const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent);
  return Math.floor(random() * ceiling);
}

export function isDue(entry: OutboxEntry, now: number): boolean {
  return entry.status === 'pending' && entry.nextAttemptAt <= now;
}

/** Whether a refused intent has outlived the window it is surfaced in. */
export function isRetirable(entry: OutboxEntry, now: number): boolean {
  return entry.status === 'failed' && now - entry.createdAt >= DEAD_AFTER_MS;
}

/** Whether a dead intent has outlived retention and may be discarded. */
export function isDiscardable(entry: OutboxEntry, now: number): boolean {
  return entry.status === 'dead' && now - entry.createdAt >= DISCARD_AFTER_MS;
}
