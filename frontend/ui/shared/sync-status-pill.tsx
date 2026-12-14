'use client';

import { TriangleAlert, CloudOff, RefreshCw } from 'lucide-react';
import { MAX_PENDING } from '@/frontend/shared/local-store/outbox';
import { SYNC_PILL_COPY } from './sync-status-pill-copy';

/** The minimal sync shape any product's pill needs. */
export interface SyncPillStatus {
  syncing: boolean;
  pending: number;
  failed: number;
  /**
   * Refused writes past their window (#1653, ADR-0273): still on the device and
   * still retryable, but no drain will attempt them again and retention will
   * discard them. Its own state because the sentence has to say *why* the write
   * is about to go, not just that it did not arrive.
   */
  dead?: number;
  online: boolean;
  retry: () => void;
  /** Last permanent failure, surfaced as the retry button's tooltip. */
  lastError?: string | null;
  lastFailedType?: string | null;
  /**
   * Why the last pull from the server failed (#369). A failed *refresh* is not a
   * failed write: nothing is queued, nothing is lost, and the rows on screen may
   * simply be older than the account's. It gets its own state so the copy can say
   * which of the two happened.
   *
   * Required so a surface that pulls cannot omit the pair and paint a false
   * "up to date" / empty state (#2523): a page without a pull supplies `null`,
   * one with a pull supplies the hook's own value and retry.
   */
  refreshError: string | null;
  /** Re-runs the pull that failed — supplied by the hook that made the request. */
  retryRefresh: () => void;
}

/**
 * The always-visible sync state (ADR-0027). Connectivity persists whether or
 * not anything is queued, permanent failures are surfaced with a retry and
 * never swallowed; pending work shows while it waits for a connection. A
 * fully-synced, connected flow renders nothing at all.
 *
 * Each state carries `data-sync-status`, so a test asks which state is on screen
 * without spelling its Arabic copy — the label comes from the generated copy
 * source (#649), and a rewritten label is not a broken pill.
 */
export function SyncStatusPill({ status }: { status: SyncPillStatus }) {
  const { syncing, pending, failed, dead = 0, online, retry, lastError, lastFailedType } = status;
  const { refreshError, retryRefresh } = status;
  const failureDetail = [lastFailedType, lastError].filter(Boolean).join(' — ');
  // The queue at its cap refuses the next write (#2446). It is derived from the
  // count the pill already shows, not carried from the write that was refused:
  // every writing screen gets the same state without handling a return value.
  const full = pending >= MAX_PENDING;

  // A dead write outranks a refused one: both are the server's refusal, but only
  // this one has a clock on it, and the button is the last chance to save it.
  if (dead > 0) {
    return (
      <button
        type="button"
        data-sync-status="expired"
        onClick={retry}
        title={failureDetail || undefined}
        aria-label={failureDetail ? SYNC_PILL_COPY.retryExpired : undefined}
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-red-300/70 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 max-sm:text-xs sm:text-sm font-bold shadow-sm transition-safe hover:bg-red-100 dark:hover:bg-red-950/70 active:scale-[0.97] cursor-pointer"
      >
        <TriangleAlert className="w-4 h-4" />
        <span>{SYNC_PILL_COPY.expired.replace('{count}', String(dead))}</span>
      </button>
    );
  }

  if (failed > 0) {
    return (
      <button
        type="button"
        data-sync-status="failed"
        onClick={retry}
        title={failureDetail || undefined}
        aria-label={failureDetail ? SYNC_PILL_COPY.retryFailed : undefined}
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-red-300/70 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 max-sm:text-xs sm:text-sm font-bold shadow-sm transition-safe hover:bg-red-100 dark:hover:bg-red-950/70 active:scale-[0.97] cursor-pointer"
      >
        <TriangleAlert className="w-4 h-4" />
        <span>{SYNC_PILL_COPY.failed.replace('{count}', String(failed))}</span>
      </button>
    );
  }

  if (!online) {
    return (
      <span
        role="status"
        data-sync-status="offline"
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-zinc-300/80 dark:border-zinc-700/80 bg-zinc-100/80 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-300 max-sm:text-xs sm:text-sm font-bold shadow-sm"
      >
        <CloudOff className="w-4 h-4" />
        <span>{SYNC_PILL_COPY.offline}</span>
        {pending > 0 && (
          <span>
            {full
              ? SYNC_PILL_COPY.full
              : SYNC_PILL_COPY.offlinePending.replace('{count}', String(pending))}
          </span>
        )}
      </span>
    );
  }

  if (full) {
    return (
      <button
        type="button"
        data-sync-status="full"
        onClick={retry}
        aria-label={SYNC_PILL_COPY.retryFailed}
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-amber-300/70 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 max-sm:text-xs sm:text-sm font-bold shadow-sm transition-safe hover:bg-amber-100 dark:hover:bg-amber-950/70 active:scale-[0.97] cursor-pointer"
      >
        <TriangleAlert className="w-4 h-4" />
        <span>{SYNC_PILL_COPY.full}</span>
      </button>
    );
  }

  // A pull that failed outranks "syncing" and "pending": those describe work
  // leaving this device, and this describes work that never arrived. A queued
  // write still outranks both, and is handled above.
  if (refreshError && retryRefresh) {
    return (
      <button
        type="button"
        data-sync-status="refresh-failed"
        onClick={retryRefresh}
        title={refreshError}
        aria-label={SYNC_PILL_COPY.refreshFailed}
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-amber-300/70 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 max-sm:text-xs sm:text-sm font-bold shadow-sm transition-safe hover:bg-amber-100 dark:hover:bg-amber-950/70 active:scale-[0.97] cursor-pointer"
      >
        <RefreshCw className="w-4 h-4" />
        <span>{SYNC_PILL_COPY.refreshFailed}</span>
      </button>
    );
  }

  if (syncing) {
    return (
      <span
        role="status"
        data-sync-status="syncing"
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-zinc-200/80 dark:border-zinc-800/80 bg-white/60 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-300 max-sm:text-xs sm:text-sm font-bold shadow-sm"
      >
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>{SYNC_PILL_COPY.syncing}</span>
      </span>
    );
  }

  if (pending > 0) {
    return (
      <span
        role="status"
        data-sync-status="pending"
        aria-live="polite"
        className="inline-flex items-center gap-2 h-10 px-4 rounded-full border border-amber-300/70 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 max-sm:text-xs sm:text-sm font-bold shadow-sm"
      >
        <span>{SYNC_PILL_COPY.pending.replace('{count}', String(pending))}</span>
      </span>
    );
  }

  return null;
}
