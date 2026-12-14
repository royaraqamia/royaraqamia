'use client';

import { useEffect, useMemo, useState } from 'react';

import { ApiError, requestWithMeta } from '@/frontend/transport/http';
import { normaliseSnapshotRoute } from '@/frontend/shared/local-store/snapshot-route';
import {
  removePublicSnapshot,
  usePublicSnapshot,
  usePublicSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import type { DeckSharePreview } from '@/shared/contracts/flashcards';
import { FLASHCARDS_COPY as C } from './flashcards-copy';
import { SharedDeckPreview } from './shared-deck-preview';

type SharedDeckRead =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: DeckSharePreview; keepable: boolean }
  | { kind: 'missing' }
  | { kind: 'limited'; message: string }
  | { kind: 'failed'; error: unknown };

interface SharedDeckAnswer {
  success: true;
  preview: DeckSharePreview;
}

/**
 * The bundled `/cards/shared/[token]` screen (#2510).
 *
 * A shared deck is one public snapshot behind a token, so the copy it painted
 * last belongs in the public snapshot scope (ADR-0073): a cold open offline
 * paints that last-seen deck with a stale marker while the live preview asks
 * the site in the background. A live 404 (an unknown or revoked link) clears
 * the copy and draws the missing state rather than keeping a stale snapshot in
 * front of it; a connection failure keeps the copy and says so.
 */
export function SharedDeckLive({ token }: { token: string }) {
  const route = useMemo(
    () => normaliseSnapshotRoute(`/cards/shared/${encodeURIComponent(token)}`),
    [token]
  );
  const snapshot = usePublicSnapshot<DeckSharePreview>(route);
  const [read, setRead] = useState<SharedDeckRead>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setRead({ kind: 'loading' });

    requestWithMeta<SharedDeckAnswer>(`/cards/api/shares/${encodeURIComponent(token)}`)
      .then(({ data, keepable }) => {
        if (!active) return;
        if (data.success && data.preview) {
          setRead({ kind: 'ready', preview: data.preview, keepable });
        } else {
          setRead({ kind: 'missing' });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 404) {
          removePublicSnapshot(route);
          setRead({ kind: 'missing' });
        } else if (error instanceof ApiError && error.status === 429) {
          setRead({ kind: 'limited', message: error.message });
        } else {
          setRead({ kind: 'failed', error });
        }
      });

    return () => {
      active = false;
    };
  }, [token, route, attempt]);

  // Only a live answer the server let us keep is recorded; a failed
  // revalidation must never erase the last-seen copy on screen.
  usePublicSnapshotRecorder(route, read.kind === 'ready' && read.keepable ? read.preview : null);

  const retry = () => setAttempt((value) => value + 1);

  if (read.kind === 'missing') {
    return (
      <main className="mx-auto flex w-full max-w-md flex-col items-center gap-2 px-4 py-16 text-center">
        <h1 className="text-xl font-black text-foreground">{C.sharedNotFoundTitle}</h1>
        <p className="text-sm text-muted-foreground">{C.sharedNotFoundBody}</p>
      </main>
    );
  }

  if (read.kind === 'limited') {
    return (
      <main className="mx-auto flex w-full max-w-md flex-col items-center gap-2 px-4 py-16 text-center">
        <h1 className="text-xl font-black text-foreground">{C.sharedLimitedTitle}</h1>
        <p className="text-sm text-muted-foreground">{read.message || C.sharedLimitedBody}</p>
      </main>
    );
  }

  const livePreview = read.kind === 'ready' ? read.preview : null;
  const stale = livePreview === null && snapshot !== null;
  const preview = livePreview ?? (stale ? snapshot : null);

  if (preview) {
    return (
      <div dir="rtl">
        {stale ? (
          <div
            data-visual="shared-deck-stale"
            className="mx-auto w-full max-w-2xl space-y-3 px-4 pt-6"
          >
            <div
              role="status"
              className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3 text-center text-xs text-warning"
            >
              <span className="rounded-full border border-warning/30 px-2.5 py-1 font-bold">
                {C.sharedStaleBadge}
              </span>
              <span>{C.sharedStaleNote}</span>
            </div>
            {read.kind === 'failed' ? (
              <ReadFailureNotice
                variant="inline"
                failure={toReadFailure(read.error, C.sharedLoadFailed)}
                onRetry={retry}
              />
            ) : null}
          </div>
        ) : null}
        <SharedDeckPreview token={token} preview={preview} />
      </div>
    );
  }

  if (read.kind === 'failed') {
    return (
      <main className="mx-auto w-full max-w-2xl px-4 py-10">
        <ReadFailureNotice
          failure={toReadFailure(read.error, C.sharedLoadFailed)}
          onRetry={retry}
        />
      </main>
    );
  }

  return (
    <main
      aria-busy="true"
      aria-label={C.sharedLoading}
      className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10"
    >
      <div className="h-64 animate-pulse rounded-3xl border border-border/60 bg-muted/20" />
      <p className="sr-only" role="status">
        {C.sharedLoading}
      </p>
    </main>
  );
}
