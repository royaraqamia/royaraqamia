/**
 * How long a composer draft lives, on the device and on the server.
 *
 * A draft is a sentence the member abandoned, not a document the product
 * promises to keep forever; opening the composer refreshes it, so a draft in
 * use never expires. Kept in its own module because the generic draft store
 * must not import the whole chat contract just for one number — that pulled the
 * chat schemas into the Community composer's bundle.
 */
export const COMPOSER_DRAFT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
