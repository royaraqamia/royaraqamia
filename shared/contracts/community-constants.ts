/** The community contract's values, apart from its schemas. */

/** The longest comment the composer accepts, and the column's own check. */
export const POST_COMMENT_MAX_LENGTH = 2000;

/**
 * The longest post body the write contract accepts (#2630), in characters.
 *
 * Far below the 1 MiB JSON transport ceiling: a sync page carries at most
 * `SYNC_PAGE_SIZE` rows, so bounding one body is what keeps a full page a
 * page rather than hundreds of MiB. The database check matches this number.
 */
export const POST_BODY_MAX = 64 * 1024;

/** One page of a thread, newest first; the cursor belongs to the server. */
export const POST_COMMENTS_PAGE_SIZE = 20;

/** The most a single thread request may ask for, so a cursor cannot be widened into a dump. */
export const POST_COMMENTS_MAX_PAGE_SIZE = 50;

/**
 * The write budget for one member.
 *
 * A like is a tap and a reader may sweep a whole feed, so its bucket is loose. A
 * comment is a written sentence and its bucket is tight — ten in five minutes is
 * one person thinking, not a script.
 */
export const POST_ENGAGEMENT_WRITE_WINDOW_MS = 5 * 60 * 1000;

export const POST_LIKE_WRITE_LIMIT = 240;

export const POST_COMMENT_WRITE_LIMIT = 10;

/** Reporting is a deliberate act, so its bucket is tighter than commenting. */
export const POST_COMMENT_REPORT_LIMIT = 5;

/** Upper bound on one bulk request, so a malformed client cannot fan out an unbounded batch. */
export const BULK_POSTS_MAX = 100;

/**
 * Longest accepted public community query. Both the anonymous suggestions
 * endpoint and the cached feed route are public, so the bound stops an overlong
 * string from driving an arbitrarily large trigram scan and, on the feed, from
 * becoming part of the `unstable_cache` key.
 */
export const COMMUNITY_SEARCH_QUERY_MAX_LENGTH = 80;

/** Longest accepted opaque feed cursor; a real one is ~90 base64url characters. */
export const COMMUNITY_INDEX_CURSOR_MAX_LENGTH = 200;
