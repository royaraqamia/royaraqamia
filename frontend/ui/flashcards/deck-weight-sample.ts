/**
 * The deck the weight gates price (#2390).
 *
 * `/cards/[deckId]` and its review are data-free Local Store shells: every id
 * draws the same document, from the same bundle. The budget needs a concrete
 * path the build can prerender and the deployed origin can answer, so these
 * pages generate this one at build time and `perf/surfaces.json` samples
 * exactly it. A generated id (a member's own deck) renders on demand as before.
 */
export const DECK_WEIGHT_SAMPLE_ID = 'first-deck';
