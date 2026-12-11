/**
 * The one fold a name search uses before it compares two Arabic strings.
 *
 * A member types what they remember: «طبيب» for «طبيب أسنان», «اسنان» for
 * «أسنان», and a Latin handle in whatever case their keyboard produced. The
 * fold takes the marks off, settles the alef/ya/ta/hamza forms a reader cannot
 * be asked to choose between, and lowercases the Latin half. It is applied to
 * both sides of every comparison, so the two cannot drift.
 *
 * `shared/contracts/quran-search.ts` folds the scripture's text with the same
 * rules and its own loose second pass; this is the plain fold the directory and
 * the roster search share. Whitespace is left alone: a two-word query has to
 * match the spacing the stored name was written with.
 */
export function foldArabic(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase();
}
