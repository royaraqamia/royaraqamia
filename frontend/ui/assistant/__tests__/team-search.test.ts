import { describe, expect, it } from 'vitest';

import { foldArabic } from '@/frontend/shared/arabic-fold';
import type { TeamSpecialist } from '@/shared/contracts/team';

import { divisionLabel, groupByDivision, teamSpecialistMatches } from '../team-search';

function specialist(overrides: Partial<TeamSpecialist> & { key: string }): TeamSpecialist {
  return {
    division: 'healthcare',
    nameAr: 'طبيب أسنان',
    roleAr: 'يشرح الخيارات والعناية',
    markVariant: 3,
    scope: 'advises',
    requiredApps: [],
    ...overrides,
  } as TeamSpecialist;
}

const DENTIST = specialist({ key: 'dentist' });
const ACCOUNTANT = specialist({
  key: 'accountant',
  division: 'finance',
  nameAr: 'محاسب',
  roleAr: 'يسجّل ويحلّل المصاريف',
  aliasLatin: 'Accountant',
});

describe('teamSpecialistMatches', () => {
  it('matches a name without its marks and in the alef/ta forms a member types', () => {
    expect(teamSpecialistMatches(DENTIST, 'طبيب اسنان')).toBe(true);
    expect(teamSpecialistMatches(ACCOUNTANT, 'محاسب')).toBe(true);
  });

  it('matches the role, the division and the Latin alias', () => {
    expect(teamSpecialistMatches(DENTIST, foldArabic('العناية'))).toBe(true);
    expect(teamSpecialistMatches(DENTIST, foldArabic('صحة'))).toBe(true);
    expect(teamSpecialistMatches(ACCOUNTANT, foldArabic('accountant'))).toBe(true);
  });

  it('draws everything for an empty query and nothing for a miss', () => {
    expect(teamSpecialistMatches(DENTIST, '')).toBe(true);
    expect(teamSpecialistMatches(DENTIST, 'مهندس')).toBe(false);
  });
});

describe('groupByDivision', () => {
  it('keeps the catalogue order and drops an empty division', () => {
    const groups = groupByDivision([DENTIST, ACCOUNTANT, specialist({ key: 'dentist-2' })]);
    expect(groups.map(([division]) => division)).toEqual(['healthcare', 'finance']);
    expect(groups[0]?.[1].map((entry) => entry.key)).toEqual(['dentist', 'dentist-2']);
  });
});

describe('divisionLabel', () => {
  it('answers the member’s word for a division', () => {
    expect(divisionLabel('healthcare')).toBe('صحة');
  });
});
