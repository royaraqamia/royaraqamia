/** The news contract's values, apart from its schemas. */

import { damascusDateKey } from '@/shared/time';
import { formatCalendarDate } from '@/shared/date-display';
import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/date-calendar';
import { toLatinDigits } from './text';
import type {
  NewsCategory,
  NewsPrivateSourceStatus,
  NewsRegion,
  NewsSourceRequestFailure,
  NewsSourceRequestStatus,
} from './news';

export const NEWS_CATEGORIES = [
  'tech',
  'politics',
  'religion',
  'economy',
  'world',
  'other',
] as const;

export const NEWS_REGIONS = ['arab', 'islamic', 'world'] as const;

export const NEWS_CATEGORY_LABELS: Record<NewsCategory, string> = {
  tech: 'تقنية',
  politics: 'سياسة',
  religion: 'دين',
  economy: 'اقتصاد',
  world: 'العالم',
  other: 'منوّع',
};

export const NEWS_REGION_LABELS: Record<NewsRegion, string> = {
  arab: 'العالم العربي',
  islamic: 'العالم الإسلامي',
  world: 'العالم',
};

/** The narrowest and widest digest the workflow is allowed to publish. */
export const NEWS_DIGEST_MIN_STORIES = 8;

export const NEWS_DIGEST_MAX_STORIES = 12;

/**
 * How long a digest survives; the sweeps in `20261023130200` and
 * `20261024160000` enforce it, and the seven-day form of both is in
 * `20261104120000` (ADR-0076's 2026-11-04 amendment). The owner's decision: a
 * digest older than a week is history nobody reads, and keeping third-party
 * summaries past the point they serve is a liability rather than an archive.
 * Search covers the same window by construction, because the rows stop existing.
 */
export const NEWS_RETENTION_DAYS = 7;

/**
 * How many stories a reader's own selection must leave before the page stops
 * honouring it. Below this the day is the full digest with a notice: filtering
 * is a preference, not a way to empty the page.
 */
export const NEWS_PERSONAL_MIN_STORIES = 3;

/** Catalogue ids are slugs; the pattern keeps a stored array free of anything else. */
export const NEWS_SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** The ceiling the table's check constraint enforces, mirrored for the contract. */
export const NEWS_MAX_SELECTED_SOURCES = 64;

/**
 * A digest of the reader's own, generated after the shared one from the same
 * fetched candidates and restricted to their sources (ADR-0079).
 *
 * It is smaller than the shared digest on purpose: a reader who follows six
 * feeds does not have twelve stories, and padding it with sources they excluded
 * would make the preference a lie. Below the minimum the nightly run publishes
 * nothing and the reader keeps the shared digest.
 */
export const NEWS_PERSONAL_DIGEST_MIN_STORIES = 3;

export const NEWS_PERSONAL_DIGEST_TARGET_STORIES = 8;

export const NEWS_PERSONAL_DIGEST_MAX_STORIES = 12;

/** What one generated personal digest costs (`news.digest.generate`). */
export const NEWS_PERSONAL_DIGEST_COST = 5;

/**
 * The states a reader's source proposal can be in.
 *
 * The reader pastes any link, so the first three states are the system's, not a
 * person's: `resolving` is a row the worker has not answered yet, `ready` is a
 * URL the worker turned into a fetchable feed, and `needs_review` is one it
 * could not (Facebook, X and Instagram have no free public read; a page may
 * simply publish no feed). Only `approved` and `rejected` are an Admin's
 * decision (ADR-0105).
 */
export const NEWS_SOURCE_REQUEST_STATUSES = [
  'resolving',
  'ready',
  'needs_review',
  'approved',
  'rejected',
] as const;

export const NEWS_SOURCE_REQUEST_STATUS_LABELS: Record<NewsSourceRequestStatus, string> = {
  resolving: 'جاري التحقّق',
  ready: 'جاهز للمراجعة',
  needs_review: 'يحتاج مراجعة',
  approved: 'مقبول',
  rejected: 'مرفوض',
};

/** Where an accepted proposal is written: the reader's own list, or the catalogue. */
export const NEWS_SOURCE_DESTINATIONS = ['private', 'catalogue'] as const;

/** How a resolved source is read: an XML feed, or a Telegram channel preview. */
export const NEWS_SOURCE_KINDS = ['feed', 'telegram'] as const;

/** Why the worker could not turn a URL into a feed. */
export const NEWS_SOURCE_REQUEST_FAILURES = [
  'unsupported',
  'no-feed',
  'unreachable',
  'quota',
] as const;

/**
 * What the reader and the Admin are told. The reader is not asked to act on
 * most of these — an Admin resolves them — so they say what happened, not what
 * to do.
 */
export const NEWS_SOURCE_REQUEST_FAILURE_LABELS: Record<NewsSourceRequestFailure, string> = {
  unsupported: 'هذه المنصّة لا تسمح بقراءة عامّة، ويحتاج مصدرها إلى إدخال يدويّ.',
  'no-feed': 'لم نجد خلاصة RSS أو Atom على هذه الصفحة.',
  unreachable: 'تعذّر الوصول إلى الرابط.',
  quota: 'وصلت إلى الحدّ الأقصى من المصادر في خطتك الحالية.',
};

/** A request an Admin can still decide, and that counts against the open rule. */
export function isOpenNewsSourceRequest(status: NewsSourceRequestStatus): boolean {
  return status === 'resolving' || status === 'ready' || status === 'needs_review';
}

export const NEWS_PRIVATE_SOURCE_STATUSES = ['ready', 'broken'] as const;

export const NEWS_PRIVATE_SOURCE_STATUS_LABELS: Record<NewsPrivateSourceStatus, string> = {
  ready: 'يعمل',
  broken: 'توقّف عن العمل',
};

/**
 * How many consecutive failures make a source `broken`. The fetch keeps the row
 * and stops fetching: a feed that is down for a day is usually back, a feed that
 * is down three days in a row is a different address.
 */
export const NEWS_PRIVATE_SOURCE_MAX_FAILURES = 3;

/**
 * The states the reader's own list draws.
 *
 * The first four are a request's own states, and the last two are the health of
 * the feed a request became. There is one badge per row: a link that turned into
 * a source stops being "approved" and becomes "يعمل" or "توقّف عن العمل", so the
 * page never shows two answers for one row.
 */
export const NEWS_OWNED_SOURCE_STATES = [
  'resolving',
  'ready',
  'needs_review',
  'rejected',
  'live',
  'broken',
] as const;

export const NEWS_SOURCE_NAME_MAX = 120;

export const NEWS_SOURCE_URL_MAX = 500;

export const NEWS_SOURCE_NOTE_MAX = 500;

/**
 * The URL a proposal is deduplicated by: fragment and trailing slash dropped,
 * host lowercased. Ports are kept, because `example.com:8080` may genuinely be a
 * different feed from `example.com`.
 */
export function canonicalNewsFeedUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return null;
  }
}

export const NEWS_SEARCH_LIMIT = 60;

/** How many suggestions the search combobox shows above the "view all" row. */
export const NEWS_SEARCH_SUGGESTION_LIMIT = 8;

/** `YYYY-MM-DD`, the only date form the page accepts in its URL. */
export const NEWS_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const NEWS_SEARCH_QUERY_MAX_LENGTH = 80;

export function isNewsCategory(value: string): value is NewsCategory {
  return (NEWS_CATEGORIES as readonly string[]).includes(value);
}

export function isNewsRegion(value: string): value is NewsRegion {
  return (NEWS_REGIONS as readonly string[]).includes(value);
}

/**
 * Reduces a typed query to what may reach PostgREST.
 *
 * The search is built as a `.or(headline_ar.ilike.%q%,summary_ar.ilike.%q%)`
 * filter, so a comma, parenthesis or quote in the query would break the filter
 * syntax rather than match text — and `%`/`_` would silently act as wildcards.
 * Keeping letters, digits, spaces and hyphens is enough for Arabic and for the
 * Latin names that appear inside Arabic copy, and leaves nothing that needs
 * escaping.
 */
export function sanitizeNewsQuery(value: string): string {
  return toLatinDigits(value)
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** The Damascus day a timestamp falls in, as `YYYY-MM-DD`. */
export function damascusDate(now: Date = new Date()): string {
  return damascusDateKey(now);
}

/**
 * A digest date for display, read in UTC because the column is a plain date.
 * A browser passes the member's active calendar; server code passes the one it
 * read for that member. A caller with neither reads the shipped Hijri default.
 */
export function formatDigestDate(
  date: string,
  calendar: DateCalendar = DEFAULT_DATE_CALENDAR
): string {
  return formatCalendarDate(date, calendar, {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** A short form for the archive strip: the day and month only. */
export function formatDigestDayShort(
  date: string,
  calendar: DateCalendar = DEFAULT_DATE_CALENDAR
): string {
  return formatCalendarDate(date, calendar, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: undefined,
  });
}
