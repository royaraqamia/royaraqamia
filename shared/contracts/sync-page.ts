/**
 * One page of a local-first pull, and the keyset that walks it (#2359).
 *
 * Every `GET <app>/api/sync` answers from the store the device keeps, so a pull
 * is a walk over `(server_updated_at, id)` — never "the whole owned set". The
 * server sends a bounded page and a cursor that names the last row it sent;
 * the client sends that cursor back and repeats until the page says there is
 * nothing more. A cold device therefore converges in `ceil(rows / page size)`
 * small responses instead of one body sized by the product's plan cap.
 *
 * The pair, not the stamp alone, is the key: a bulk write (an `.apkg` import,
 * a replayed Outbox flush) stamps thousands of rows with one transaction's
 * `now()`, so paging on the stamp alone would skip every row but the first of
 * the tie. Ordering by `id` inside the stamp makes the page boundary exact.
 *
 * Flashcards is the first pull on this contract; the four older ones (`notes`,
 * `habitflow`, `quran`, `spendtrack`) adopt it in #2254, and a new pull is
 * expected to start here rather than grow its own paging rule.
 */

/** Rows one pull may carry per owned table. Chosen so a 10,000-card deck is 20 pages. */
export const SYNC_PAGE_SIZE = 500;

/**
 * The most pages one pull drains before it yields to the UI and resumes on the
 * next event. A bound that never runs out is the unbounded pull again, one
 * round trip at a time; the cursor is persisted after every page, so stopping
 * here loses nothing.
 */
export const SYNC_PULL_MAX_PAGES = 100;

/**
 * How long a product's tombstone-prune job keeps a deleted row, in days (#2573).
 * The database job (`prune_<product>_tombstones`) carries the same window; a
 * device whose cursor was issued before it may have missed a pruned tombstone,
 * so the server answers `resetRequired` and the client re-snapshots.
 */
export const SYNC_TOMBSTONE_RETENTION_DAYS = 90;
export const SYNC_TOMBSTONE_RETENTION_MS = SYNC_TOMBSTONE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
