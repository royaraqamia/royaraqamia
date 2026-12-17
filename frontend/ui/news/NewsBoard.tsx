'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useReducer } from 'react';

import { subscribeToNewsDigestChanges } from '@/frontend/api/news';
import { normaliseSnapshotRoute } from '@/frontend/shared/local-store/snapshot-route';
import {
  usePublicSnapshot,
  usePublicSnapshotRecorder,
} from '@/frontend/shared/local-store/snapshot';
import { requestWithMeta } from '@/frontend/transport/http';
import { formatCount } from '@/frontend/shared/format';
import { homeTabHref } from '@/shared/contracts/home-services-catalog';
import { NEWS_DIGEST_COPY } from './news-digest-copy';
import { NewsFilters } from '@/frontend/ui/news/NewsFilters';
import { NewsSearch } from '@/frontend/ui/news/NewsSearch';
import { StoryCard } from '@/frontend/ui/news/StoryCard';
import {
  newsBoardReadInitialState,
  newsBoardReadReducer,
} from '@/frontend/ui/news/news-board.reducer';
import {
  offlineNewsView,
  toNewsDigestSnapshot,
  trimNewsSnapshot,
  type NewsDigestSnapshot,
} from '@/frontend/ui/news/news-snapshot';
import { newsScreenScope } from '@/frontend/ui/news/news-screen-scope';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { HeroCtaButton, HeroCtaSheen } from '@/frontend/ui/shared/hero-cta-button';
import { useSignInPrompt } from '@/frontend/ui/shared/use-sign-in-prompt';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { NEWS_RETENTION_DAYS } from '@/shared/contracts/news-constants';
import type {
  NewsBoard as NewsBoardData,
  NewsCategory,
  NewsSearchSuggestion,
} from '@/shared/contracts/news';

const BOARD_ERROR = NEWS_DIGEST_COPY.pageError;

/** A digest published while the reader is looking folds its burst into one read. */
const REFRESH_DEBOUNCE_MS = 1200;

/**
 * The `/news` digest, read by the client so the document can be a shell (#555).
 *
 * The page used to read the board on the server from its `searchParams`, which
 * is exactly what kept `/news` out of the precache: a document whose content
 * depends on the URL cannot be prerendered, so an offline open fell through to
 * `/` (ADR-0071). The filters now live in the URL *and* on the client, and the
 * digest arrives as a read (`/api/news/board`).
 *
 * That leaves one frame with no rows online, and offline a read that cannot
 * answer at all. The public snapshot store closes both: the rows this component
 * last painted are written after they paint, and the next cold mount paints them
 * synchronously — before the request above is even made — then replaces them
 * wholesale when the read answers. Stale is named rather than hidden: a snapshot
 * on screen says when it was taken and offers the retry (ADR-0031's inline
 * state), and every filter inside it is disabled, because a filter is a read and
 * a read without a connection is the thing being named.
 *
 * What the snapshot never holds is the reader's own half of the board: the
 * merged list and the reader's source selection are `no-store` answers. A
 * merged answer carries the public `sharedDay`, and that is the only part
 * recorded — so offline paints the public digest, never a personal row
 * (ADR-0079, ADR-0253).
 */
export function NewsBoard() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const { requireSignIn, dialog: signInPrompt } = useSignInPrompt();

  const route = useMemo(() => normaliseSnapshotRoute(pathname, search), [pathname, search]);
  const apiUrl = useMemo(() => normaliseSnapshotRoute('/api/news/board', search), [search]);

  const snapshot = usePublicSnapshot<NewsDigestSnapshot>(route);
  // The latest digest is the shared fallback for a filter or search changed
  // while offline: the exact route's copy wins when this device has visited it,
  // and otherwise the local filter answers from the latest copy it holds.
  const baseSnapshot = usePublicSnapshot<NewsDigestSnapshot>('/news');
  const query = useMemo(
    () => ({
      q: searchParams.get('q') ?? '',
      category: (searchParams.get('category') as NewsCategory | null) ?? null,
      date: searchParams.get('date') ?? null,
    }),
    [searchParams]
  );

  const [state, dispatch] = useReducer(newsBoardReadReducer, undefined, newsBoardReadInitialState);
  const { answer, failure, loading, attempt } = state;

  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: 'readStarted' });

    requestWithMeta<{ board: NewsBoardData }>(apiUrl, { signal: controller.signal })
      .then(({ data, keepable }) => {
        const capturedAt = new Date().toISOString();
        const board = data.board;
        const next = toNewsDigestSnapshot(board, capturedAt);
        // A merged answer is `no-store` (ADR-0253), but the public half it
        // carries is recordable: it is the shared digest, and it is what offline
        // is allowed to paint. A 200 with no digest and no search is not
        // recordable either: it would erase the last good offline copy on the
        // next visit (#620).
        const publicNext = board.sharedDay
          ? toNewsDigestSnapshot({ ...board, day: board.sharedDay }, capturedAt)
          : null;
        const hasRows = board.day !== null || board.search !== null;
        const recordable = publicNext ?? (keepable && !board.readerScoped && hasRows ? next : null);
        dispatch({
          type: 'readSucceeded',
          answer: {
            url: apiUrl,
            board: next,
            cards: board.cards ?? null,
            recordable,
          },
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({ type: 'readFailed', failure: toReadFailure(error, BOARD_ERROR) });
      });

    return () => controller.abort();
  }, [apiUrl, attempt]);

  const retry = useCallback(() => dispatch({ type: 'retryRequested' }), []);

  // A published digest reaches a reader without a reload (ADR-0060's hint,
  // pointed at a public table). A channel that cannot open costs freshness,
  // never the page.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => dispatch({ type: 'retryRequested' }), REFRESH_DEBOUNCE_MS);
    };

    const stop = subscribeToNewsDigestChanges({
      onInsert: refresh,
      onUpdate: refresh,
      onDelete: refresh,
    });

    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // A read answers one URL, so the answer is bound to the URL that asked for it
  // (#640). Without the binding a filter change keeps painting the previous
  // URL's board under the new URL's filters — while the new read is in flight,
  // and worse, after it fails: the board is not null, so `stale` cannot label it
  // and a reader sees one day's digest under another day's date. A retry asks
  // the same URL again, which is the one case where keeping the board on screen
  // is right.
  const live = answer?.url === apiUrl ? answer : null;

  usePublicSnapshotRecorder(route, live?.recordable ?? null, { trim: trimNewsSnapshot });

  // The live answer replaces the snapshot wholesale; the snapshot is what a
  // cold mount and an unreachable server have to paint.
  const offline = useMemo(
    () => snapshot ?? (baseSnapshot ? offlineNewsView(baseSnapshot, query) : null),
    [snapshot, baseSnapshot, query]
  );
  const view = live?.board ?? offline;
  const showingSnapshot = live === null && view !== null;
  const cards = live?.cards ?? null;
  const cachedSuggestions = useMemo<NewsSearchSuggestion[]>(() => {
    const source = baseSnapshot ?? snapshot;
    if (!source) return [];
    const rows: NewsSearchSuggestion[] = [];
    const seen = new Set<string>();
    if (source.day) {
      for (const story of source.day.stories) {
        if (seen.has(story.id)) continue;
        seen.add(story.id);
        rows.push({
          id: story.id,
          headline: story.headline,
          category: story.category,
          sourceName: story.sourceName,
          digestDate: source.day.digest.date,
        });
      }
    }
    for (const hit of source.search?.hits ?? []) {
      if (seen.has(hit.id)) continue;
      seen.add(hit.id);
      rows.push({
        id: hit.id,
        headline: hit.headline,
        category: hit.category,
        sourceName: hit.sourceName,
        digestDate: hit.digestDate,
      });
    }
    return rows;
  }, [baseSnapshot, snapshot]);

  // One list, so the route names the whole screen; the query chips are the
  // route provider's own state (ADR-0181, ADR-0253).
  useScreenScope(newsScreenScope());

  if (!view) {
    return (
      <div className="space-y-8">
        <NewsLoadingSkeleton />
        {failure ? (
          <div data-visual="news-unavailable">
            <ReadFailureNotice failure={failure} onRetry={retry} />
          </div>
        ) : (
          <p className="sr-only" role="status">
            {NEWS_DIGEST_COPY.loading}
          </p>
        )}
      </div>
    );
  }

  const stories = view.day?.stories ?? [];

  return (
    <div className="space-y-4">
      <NewsSearch query={query.q} category={query.category} fallbackHits={cachedSuggestions} />

      <NewsFilters
        date={query.date}
        category={query.category}
        query={query.q}
        dates={view.dates}
        isSearching={view.search !== null}
      />

      <div className="mt-8">
        {view.search ? (
          <section aria-labelledby="news-search-heading">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="news-search-heading" className="text-lg font-extrabold">
                نتائج البحث عن «{view.search.query}»
              </h2>
              <span className="text-xs text-muted-foreground">{view.search.hits.length} نتيجة</span>
            </div>

            {view.search.hits.length > 0 ? (
              <div className="space-y-4">
                {view.search.hits.map((hit) => (
                  <StoryCard key={hit.id} story={hit} digestDate={hit.digestDate} />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-border/60 bg-card/85 p-6 text-center text-sm text-muted-foreground">
                لا نتائج مطابقة في أخبار آخر {NEWS_RETENTION_DAYS} أيام.
              </p>
            )}

            {view.search.truncated ? (
              <p className="mt-4 text-center text-xs text-muted-foreground">
                هناك نتائج أكثر مما تعرضه الصفحة؛ جرّب كلمة أدق.
              </p>
            ) : null}
          </section>
        ) : view.day ? (
          <section aria-label="مُلخَّص اليوم">
            {stories.length > 0 ? (
              <div className="space-y-4">
                {stories.map((story) => (
                  <StoryCard key={story.id} story={story} />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-border/60 bg-card/85 p-6 text-center text-sm text-muted-foreground">
                {NEWS_DIGEST_COPY.categoryEmpty}
              </p>
            )}
          </section>
        ) : (
          <section
            data-visual="news-empty"
            className="rounded-3xl border border-border/60 bg-card/85 p-8 text-center"
          >
            <h2 className="text-xl font-extrabold">{NEWS_DIGEST_COPY.emptyTitle}</h2>
            <p className="mt-3 text-sm leading-7 text-muted-foreground">
              {view.hasAnyDigest
                ? NEWS_DIGEST_COPY.emptyRetention.replace('{days}', String(NEWS_RETENTION_DAYS))
                : NEWS_DIGEST_COPY.emptyFirst}
            </p>
            {view.hasAnyDigest ? (
              <Link
                href={homeTabHref('/news')}
                className="mt-5 inline-flex rounded-xl bg-selected px-4 py-2 text-sm font-bold text-selected-foreground transition-colors hover:bg-selected/90"
              >
                {NEWS_DIGEST_COPY.latestDigest}
              </Link>
            ) : null}
          </section>
        )}

        {cards ? (
          <div
            data-visual="news-cards"
            className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5 text-center"
          >
            <p className="text-sm leading-7 text-muted-foreground">
              {cards.visitor
                ? NEWS_DIGEST_COPY.cardsVisitor
                    .replace('{shown}', formatCount(cards.shown))
                    .replace('{total}', formatCount(cards.total))
                : NEWS_DIGEST_COPY.cardsMember
                    .replace('{shown}', formatCount(cards.shown))
                    .replace('{total}', formatCount(cards.total))}
            </p>
            {cards.visitor ? (
              <HeroCtaButton type="button" onClick={() => requireSignIn('/news')} className="mt-4">
                {NEWS_DIGEST_COPY.signIn}
              </HeroCtaButton>
            ) : (
              <HeroCtaButton asChild className="mt-4">
                <Link href="/pricing">
                  <HeroCtaSheen />
                  <span className="relative z-10">{NEWS_DIGEST_COPY.seePlans}</span>
                </Link>
              </HeroCtaButton>
            )}
          </div>
        ) : null}
      </div>

      {failure && !showingSnapshot ? (
        <div data-visual="news-unavailable">
          <ReadFailureNotice failure={failure} onRetry={retry} />
        </div>
      ) : null}
      {loading && !showingSnapshot ? (
        <p className="sr-only" role="status">
          {NEWS_DIGEST_COPY.refreshing}
        </p>
      ) : null}
      {signInPrompt}
    </div>
  );
}

/**
 * The frame before the first answer. It is only ever seen online and with
 * nothing remembered: a snapshot paints instead of this, which is the point of
 * the store.
 */
function NewsLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className="rounded-2xl border border-border/60 bg-muted/20 p-5">
          <div className="h-4 w-24 rounded-full bg-muted/60" />
          <div className="mt-4 h-5 w-3/4 rounded-full bg-muted/70" />
          <div className="mt-3 h-3.5 w-full rounded-full bg-muted/50" />
          <div className="mt-2 h-3.5 w-2/3 rounded-full bg-muted/50" />
        </div>
      ))}
    </div>
  );
}
