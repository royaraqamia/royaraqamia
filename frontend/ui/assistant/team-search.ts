import { foldArabic } from '@/frontend/shared/arabic-fold';
import type { TeamDivision, TeamSpecialist } from '@/shared/contracts/team';

import { ASSISTANT_HOME_COPY as COPY } from './assistant-home-copy';

/** A division in the member's words, with the catalogue id as the fallback. */
export function divisionLabel(division: TeamDivision): string {
  return COPY.divisionLabels[division] ?? division;
}

/**
 * One roster entry against a folded query.
 *
 * A member can type a name, a role, a division, the Latin alias or the catalogue
 * key, so every one of them is folded into the same haystack. This is the roster
 * half of the picker's search; the member half folds a name and a handle.
 */
export function teamSpecialistMatches(entry: TeamSpecialist, foldedQuery: string): boolean {
  if (foldedQuery === '') return true;
  return foldArabic(
    `${entry.nameAr} ${entry.roleAr} ${divisionLabel(entry.division)} ${entry.aliasLatin ?? ''} ${entry.key}`
  ).includes(foldedQuery);
}

/**
 * The filtered roster, still in the catalogue's division order: the first
 * division that has a match leads, and a division with no match is not drawn.
 * Groups keep the catalogue's own order inside them.
 */
export function groupByDivision(
  entries: readonly TeamSpecialist[]
): Array<[TeamDivision, TeamSpecialist[]]> {
  const groups = new Map<TeamDivision, TeamSpecialist[]>();
  for (const entry of entries) {
    const list = groups.get(entry.division) ?? [];
    list.push(entry);
    groups.set(entry.division, list);
  }
  return [...groups.entries()];
}
