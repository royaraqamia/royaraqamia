/**
 * The thread layer's view of the specialist catalogue (ADR-0232).
 *
 * The catalogue is code, not a table: a thread stores only `specialist_key`
 * and resolves the name here. A retired key stays in this module with
 * `retired: true`, so an old thread still resolves and answers; hiding the key
 * from the picker is a separate decision (#2010/#2017), never a database row.
 *
 * #2008 adds the seam the title generator reads. The authored bodies, names
 * and scopes arrive with the catalogue child of #2005, which extends this
 * module rather than adding a second resolver.
 */
export interface SpecialistThreadEntry {
  key: string;
  nameAr: string;
  retired: boolean;
}

export const SPECIALISTS: readonly SpecialistThreadEntry[] = [];

/** The name a new thread's title is written from, retired entries included. */
export function specialistByKey(key: string): SpecialistThreadEntry | null {
  return SPECIALISTS.find((entry) => entry.key === key) ?? null;
}
