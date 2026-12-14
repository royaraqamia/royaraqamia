'use client';

import '@/app/rates/app.css';
import { useEffect, useState } from 'react';

import { RatesExplorer } from '@/frontend/ui/rates/RatesExplorer';
import { Button } from '@/frontend/ui/primitives/button';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import {
  usePublicSnapshot,
  usePublicSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { requestWithMeta } from '@/frontend/transport/http';
import type { RatesBoard } from '@/shared/contracts/rates';

import { formatRateDateLabel } from './rate-format';
import { RATES_PAGE_COPY } from './rates-page-copy';

/**
 * The board a device keeps (#2505).
 *
 * The page's read is the public board, so the copy belongs in the public
 * snapshot scope (ADR-0073, #555). `capturedAt` is when this device received it:
 * the header keeps naming the board's own quote date, and the saved copy adds
 * the stale badge rather than pretending the numbers are current.
 */
export interface RatesSnapshot {
  board: RatesBoard;
  capturedAt: string;
}

/** The snapshot's route key; the surface is the same screen on the site and in the app. */
export const RATES_SNAPSHOT_ROUTE = 'rates';

/** What the board read is doing, when this surface owns the read. */
type BoardRead =
  | { kind: 'loading' }
  | { kind: 'ready'; board: RatesBoard; capturedAt: string; keepable: boolean }
  | { kind: 'failed' };

interface RatesSurfaceProps {
  /**
   * The board from the route's loader. Omitted, the surface reads the same board
   * from `/api/rates/board` — the shape the app already consumes (#658) — which
   * is how the homepage draws it without a second interpretation (ADR-0151).
   */
  board?: RatesBoard | null;
}

/**
 * The rates surface, without the page frame: the route draws it inside its
 * `main`, and the homepage under the strip.
 *
 * A board the route could not read is no board at all: the surface owns the read
 * (#1743). On the device it paints the last answer first and revalidates behind
 * it (ADR-0268), which is what makes `/rates` open offline while the board's own
 * timestamp and the stale badge keep it from reading as current (#2505).
 */
export function RatesSurface({ board }: RatesSurfaceProps) {
  const owned = board === undefined || board === null;
  const [attempts, setAttempts] = useState(0);
  const [read, setRead] = useState<BoardRead>({ kind: 'loading' });

  const snapshot = usePublicSnapshot<RatesSnapshot>(RATES_SNAPSHOT_ROUTE);

  useEffect(() => {
    if (!owned) return;
    let active = true;
    setRead({ kind: 'loading' });

    requestWithMeta<RatesBoard>('/api/rates/board', { credentials: 'same-origin' })
      .then(({ data, keepable }) => {
        if (active)
          setRead({ kind: 'ready', board: data, capturedAt: new Date().toISOString(), keepable });
      })
      .catch(() => {
        if (active) setRead({ kind: 'failed' });
      });

    return () => {
      active = false;
    };
  }, [owned, attempts]);

  /** Re-run the owned read; the face returns to loading while it answers. */
  const retry = () => setAttempts((value) => value + 1);

  // Only a live answer is recorded, and only when the server let it be kept; a
  // failed revalidation with a copy on screen must not erase that copy.
  usePublicSnapshotRecorder(
    RATES_SNAPSHOT_ROUTE,
    owned && read.kind === 'ready' && read.keepable
      ? { board: read.board, capturedAt: read.capturedAt }
      : null
  );

  const live = owned ? (read.kind === 'ready' ? read.board : null) : board;
  const saved = live === null && snapshot !== null ? snapshot : null;
  const view = live ?? saved?.board ?? null;
  const stale = saved !== null;
  // «م.» names the Gregorian calendar; it would be false beside a Hijri day.
  const gregorian = activeDateCalendar() === 'gregorian';

  return (
    <div className="cv-auto mx-auto max-w-3xl px-4">
      <header className="mb-10 text-center">
        <div data-visual="title">
          <SectionTitle as="h1">
            <SectionTitleHighlight>{RATES_PAGE_COPY.pageTitle}</SectionTitleHighlight>
          </SectionTitle>
        </div>

        {view ? (
          <div
            data-visual="board"
            className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-muted-foreground"
          >
            <span>
              {RATES_PAGE_COPY.updatedLabel}{' '}
              <strong className="font-bold text-foreground">
                {formatRateDateLabel(view.providerQuoteDate)}
                {gregorian ? ' م.' : ''}
              </strong>
            </span>
            {stale || view.isStale ? (
              <span className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 font-bold text-warning">
                {RATES_PAGE_COPY.staleBadge}
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      {view ? (
        <>
          <RatesExplorer board={view} />
          {/* A saved board that could not be refreshed says so and offers the
              same retry; the numbers above stay, because a copy with its date
              on it is better than an empty page (ADR-0031). */}
          {stale && read.kind === 'failed' ? (
            <div
              data-visual="rates-stale"
              role="status"
              className="mt-6 rounded-3xl border border-border/60 bg-card/85 p-6 text-center text-sm text-muted-foreground"
            >
              <p>{RATES_PAGE_COPY.failureBody}</p>
              <Button type="button" variant="outline" size="sm" className="mt-4" onClick={retry}>
                {READ_FAILURE_COPY.retry}
              </Button>
            </div>
          ) : null}
        </>
      ) : owned && read.kind === 'loading' ? (
        <div
          aria-busy="true"
          aria-label={RATES_PAGE_COPY.pageTitle}
          className="h-72 animate-pulse rounded-3xl border border-border/60 bg-muted/20"
        />
      ) : (
        <div
          role="status"
          className="rounded-3xl border border-border/60 bg-card/85 p-8 text-center text-muted-foreground"
        >
          <p>{RATES_PAGE_COPY.failureBody}</p>
          <Button type="button" variant="outline" size="sm" className="mt-5" onClick={retry}>
            {READ_FAILURE_COPY.retry}
          </Button>
        </div>
      )}
    </div>
  );
}
