/**
 * Arabic counted-noun agreement, in one place.
 *
 * A numeral picks the noun's form: 1 singular, 2 dual, 3-10 plural (`few`),
 * 11-99 singular accusative (`many`), and 0 / round hundreds and above the plain
 * singular (`other`). The words stay in the surface's `shared/copy/*.json`
 * (ADR-0104: the formatter answers the form, the copy owns the sentence), so
 * this module only says which of the five a count takes.
 *
 * The 3-10 and 11-99 rules read `count % 100`, but the dual is exact: 102 takes
 * `other` («102 آية»), not `two` («102 آيتان»), because the noun after a
 * compound numeral follows the last component of the sentence, not of the
 * remainder. Four surfaces still carry their own copy of this rule
 * (`post-time.tsx`, `calendar-format.ts`, `reminder-copy.ts`,
 * `consultation.ts`); a new counted noun imports it from here instead (#2331).
 */
export type ArabicCountForm = 'one' | 'two' | 'few' | 'many' | 'other';

/** The five forms of one counted noun, as the copy file declares them. */
export interface ArabicCountForms {
  one: string;
  two: string;
  few: string;
  many: string;
  other: string;
}

/** The form a count takes in Arabic. */
export function arabicCountForm(count: number): ArabicCountForm {
  if (count === 1) return 'one';
  if (count === 2) return 'two';

  const remainder = Math.abs(count) % 100;
  if (remainder >= 3 && remainder <= 10) return 'few';
  if (remainder >= 11 && remainder <= 99) return 'many';
  return 'other';
}

/**
 * The noun with its numeral substituted: `286` → «286 آية», `2` → «آيتان».
 *
 * A form with no `{count}` is printed as it stands, which is how Arabic counts
 * the dual (and why a sentence like «أمس» can carry no number at all).
 */
export function arabicCount(count: number, forms: ArabicCountForms): string {
  return forms[arabicCountForm(count)].replace('{count}', count.toLocaleString('en-US'));
}
