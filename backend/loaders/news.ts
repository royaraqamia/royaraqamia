import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { identity } from '@/backend/config/identity';
import {
  createNewsPersonalDigestServiceFor,
  createNewsPreferencesServiceFor,
  createNewsServiceFor,
} from '@/backend/config/news';
import { getPublicSupabase } from '@/backend/config/supabase';
import type { Database } from '@/backend/models/database.types';
import { NEWS_DIGEST_SERVER_COPY } from '@/backend/services/news/news-digest-copy';
import { AppError, describeError } from '@/backend/shared/errors';
import { logger } from '@/backend/shared/logger';
import {
  newsQuerySchema,
  type NewsBoard,
  type NewsDay,
  type NewsQuery,
  type NewsSearchHit,
  type NewsSearchSuggestion,
  type NewsSearchSuggestions,
  type NewsSourcePreferences,
  type NewsStory,
} from '@/shared/contracts/news';

/**
 * Reads everything `/news` renders for one request.
 *
 * The page is dynamic (its `searchParams` carry the reader's query and day), so
 * this is a plain read per request rather than an `unstable_cache` one: caching
 * would fight the Realtime refresh the page relies on to show a digest the
 * moment the workflow publishes it.
 *
 * A failure is thrown as {@link NewsBoardReadError} rather than answered as an
 * empty board, because the client records only what it actually read: an empty
 * board that a transient failure produced must not replace the last good
 * offline copy. The route turns the error into a 503, which lands in the
 * client's failure path instead of the "no digest yet" one.
 */

export type NewsSearchParams = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export function parseNewsQuery(params: NewsSearchParams): NewsQuery {
  const parsed = newsQuerySchema.safeParse({
    q: firstValue(params.q),
    category: firstValue(params.category),
    date: firstValue(params.date),
  });
  if (!parsed.success) return {};

  // The pattern admits `2026-13-99`; a date Postgres would reject becomes a
  // request that falls back to the latest day rather than a 500 the reader sees.
  if (parsed.data.date && Number.isNaN(Date.parse(`${parsed.data.date}T00:00:00Z`))) {
    return { ...parsed.data, date: undefined };
  }

  return parsed.data;
}

/**
 * A board read that failed, so the route can answer 503 instead of painting an
 * empty digest over the reader's saved one (#620).
 */
export class NewsBoardReadError extends AppError {
  constructor(readonly scope: 'shared' | 'personal') {
    super(NEWS_DIGEST_SERVER_COPY.pageError, 503, 'news_board_read_failed');
    this.name = 'NewsBoardReadError';
  }
}

interface Reader {
  userId: string;
  client: SupabaseClient<Database>;
  preferences: NewsSourcePreferences;
}

/** The reader a request already resolved, so the page does not resolve twice. */
export interface NewsViewer {
  userId: string;
  client: SupabaseClient<Database>;
}

/**
 * The signed-in reader, or null for a visitor.
 *
 * `resolveOptional` is what keeps this off the anonymous path: no session cookie
 * means no client is built and no auth round-trip happens, so the public page
 * does not pay for a preference only members can have. A failed read is the same
 * as no preference — showing the shared digest is never wrong.
 */
async function readReader(viewer?: NewsViewer | null): Promise<Reader | null> {
  try {
    let resolved: NewsViewer | null;
    if (viewer !== undefined) {
      resolved = viewer;
    } else {
      const { user, client } = await identity.resolveOptional();
      resolved = user && client ? { userId: user.id, client } : null;
    }
    if (!resolved) return null;

    const preferences = await createNewsPreferencesServiceFor(resolved.client).get(resolved.userId);
    return {
      userId: resolved.userId,
      client: resolved.client,
      preferences,
    };
  } catch (error) {
    logger.warn("Failed to read the reader's news preferences", { error: String(error) });
    return null;
  }
}

async function loadSharedBoard(
  query: NewsQuery,
  sourceIds: readonly string[] | null
): Promise<NewsBoard> {
  const service = createNewsServiceFor(getPublicSupabase());
  return service.getBoard(query, { sourceIds });
}

/** One board read, logged and rethrown as the typed failure the route answers. */
async function readBoard<T>(scope: 'shared' | 'personal', read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    logger.error('Failed to load the news board', { scope, error: describeError(error) });
    throw new NewsBoardReadError(scope);
  }
}

/**
 * The page's one list: the reader's own stories first, then the shared digest's
 * remainder (ADR-0253).
 *
 * Both digests are rewrites of the same candidate list, so the same article
 * carries the same `sourceUrl`; the fragment never names a different article
 * and is ignored. The personal copy wins the duplicate, because it is the one
 * the reader asked the nightly run for.
 */
function mergeDays(shared: NewsDay | null, personal: NewsDay | null): NewsDay | null {
  if (!personal) return shared;
  if (!shared) return personal;

  const seen = new Set(personal.stories.map(storyKey));
  const stories = [
    ...personal.stories,
    ...shared.stories.filter((story) => !seen.has(storyKey(story))),
  ].map((story, position) => ({ ...story, position }));

  return {
    digest: { ...shared.digest, storyCount: stories.length },
    stories,
  };
}

/** The article's identity across the two digests: its source URL, without the fragment. */
function storyKey(story: NewsStory): string {
  return story.sourceUrl.trim().replace(/#.*$/, '');
}

export async function loadNewsBoard(
  params: NewsSearchParams = {},
  viewer?: NewsViewer | null
): Promise<NewsBoard> {
  const query = parseNewsQuery(params);
  const reader = await readReader(viewer);
  const shared = await readBoard('shared', () =>
    loadSharedBoard(query, reader?.preferences.sourceIds ?? null)
  );

  if (!reader) {
    return { ...shared, sharedDay: null, readerScoped: false };
  }

  const personalService = createNewsPersonalDigestServiceFor(reader.client);
  // A search is the retained window as published, so it never answers with a
  // personal digest; the personal read is skipped rather than filtered.
  const personalDay = shared.search
    ? null
    : await readBoard('personal', () => personalService.get(reader.userId, query));
  // Without an explicit day, `getLatest` may return a digest older than the
  // shared one (the nightly run skipped this reader, or generation failed).
  // Showing that as today's briefing would present stale news, so the latest
  // personal digest only counts when it is for the day the board shows. An
  // explicit `?date=` is already pinned by `getByDate`; with no shared digest
  // at all there is nothing to compare against and the latest may be shown.
  const personalMatchesDay =
    personalDay !== null &&
    (query.date !== undefined ||
      shared.day === null ||
      personalDay.digest.date === shared.day.digest.date);
  const mergedPersonal = personalMatchesDay ? personalDay : null;

  return {
    ...shared,
    day: mergeDays(shared.day, mergedPersonal),
    hasAnyDigest: shared.hasAnyDigest || personalDay !== null,
    // The personal rows are reader-scoped; a preference-narrowed shared board
    // is too. The public half is only recordable when neither narrowed it.
    readerScoped: mergedPersonal !== null || shared.preferences !== null,
    sharedDay: mergedPersonal !== null && shared.preferences === null ? shared.day : null,
  };
}

/**
 * Story suggestions for the `/news` search combobox.
 *
 * Not cached: it is keyed on the visitor's keystrokes and served on the request
 * path. A read failure is thrown rather than answered as "no results", so the
 * combobox can name the failure instead of implying the month is empty
 * (ADR-0031).
 *
 * `cap` is the reader's Card allowance, the same one the board applies: a
 * suggestion is a story card like any other, so an uncapped list would be a
 * one-request way around the limit (ADR-0093). Each row is also cut down to
 * the fields the combobox renders — its body and source link are only served
 * by the board's search.
 */
export async function loadNewsSearch(term: string, cap: number): Promise<NewsSearchSuggestions> {
  const service = createNewsServiceFor(getPublicSupabase());
  const hits = await service.searchSuggestions(term);
  return { hits: hits.slice(0, cap).map(toSuggestion) };
}

function toSuggestion(hit: NewsSearchHit): NewsSearchSuggestion {
  return {
    id: hit.id,
    headline: hit.headline,
    category: hit.category,
    sourceName: hit.sourceName,
    digestDate: hit.digestDate,
  };
}
