/** The notes contract's values, apart from its schemas. */

import { toLatinDigits } from '@/shared/contracts/text';

/** The body's ceiling: a very long note, still a bounded row. */
export const NOTE_BODY_MAX = 100_000;

/** A body is kept as written apart from digit normalisation and the hard cap. */
export function normalizeNoteBody(value: string): string {
  return toLatinDigits(value).slice(0, NOTE_BODY_MAX);
}
