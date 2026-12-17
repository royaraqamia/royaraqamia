/** The follows contract's values, apart from its schemas. */

/**
 * How many follows one member may write in a minute.
 *
 * Not a product cap: this directory is small, and a total ceiling would either
 * never bind or bind on a member who is simply enthusiastic. What it stops is a
 * script walking the roster, which is the abuse this surface can actually meet.
 * Revisit it with a daily ceiling when the directory passes about a thousand
 * members, where "follow everyone" stops being a human act.
 */
export const FOLLOW_WRITE_LIMIT = 30;

export const FOLLOW_WRITE_WINDOW_MS = 60_000;

/** Rows per page on a follower or following list. */
export const FOLLOW_LIST_PAGE_SIZE = 30;
