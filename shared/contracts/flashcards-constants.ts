/** The flashcards contract's values, apart from its schemas. */

import { toLatinDigits } from '@/shared/contracts/text';

/** A deck's title ceiling: a name, not a paragraph. */
export const DECK_TITLE_MAX = 200;
/** A deck's description: a sentence or two about what it holds. */
export const DECK_DESCRIPTION_MAX = 2_000;
/** One card side's ceiling: an ayah, a definition, a long sentence. */
export const CARD_TEXT_MAX = 10_000;
/**
 * Bytes one `.apkg` upload may be (ADR-0259). Shared so the picker can refuse a
 * file the server would, without reading it first.
 */
export const APKG_MAX_BYTES = 20 * 1024 * 1024;

/**
 * A share token is 24 random bytes as base64url: 32 URL-safe characters the
 * server minted, never a value the client chooses (ADR-0259). The pattern is
 * shared so the route refuses a malformed token before it reaches the database.
 */
export const DECK_SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** How many cards a preview draws before "and N more". */
export const DECK_SHARE_SAMPLE_CARDS = 3;

/** A title is kept as written apart from digit normalisation and the cap. */
export function normalizeDeckTitle(value: string): string {
  return toLatinDigits(value).slice(0, DECK_TITLE_MAX);
}

/** A description is kept as written apart from digit normalisation and the cap. */
export function normalizeDeckDescription(value: string): string {
  return toLatinDigits(value).slice(0, DECK_DESCRIPTION_MAX);
}

/** A card side is kept as written apart from digit normalisation and the cap. */
export function normalizeCardText(value: string): string {
  return toLatinDigits(value).slice(0, CARD_TEXT_MAX);
}

/**
 * A cloze card is only reviewable with at least one `{{cN::…}}` marker; the
 * check lives here so both sides agree on what a cloze is.
 */
export function hasClozeMarker(value: string): boolean {
  return /\{\{c\d+::[^}]*\}\}/.test(value);
}
