import { describe, expect, it } from 'vitest';

import { arabicCount, arabicCountForm } from '@/shared/text/arabic-count';

const AYAH = {
  one: '{count} آية',
  two: 'آيتان',
  few: '{count} آيات',
  many: '{count} آيةً',
  other: '{count} آية',
};

/** The five forms a numeral takes: 1, 2, 3-10, 11-99, and 0 / 100+. */
describe('arabicCountForm', () => {
  it('counts one and two exactly', () => {
    expect(arabicCountForm(1)).toBe('one');
    expect(arabicCountForm(2)).toBe('two');
  });

  it('takes the plural for three to ten', () => {
    for (const count of [3, 5, 7, 10, 103, 110]) {
      expect(arabicCountForm(count), String(count)).toBe('few');
    }
  });

  it('takes the singular accusative for eleven to ninety-nine', () => {
    for (const count of [11, 12, 43, 99, 143]) {
      expect(arabicCountForm(count), String(count)).toBe('many');
    }
  });

  it('takes the plain singular for zero and the round hundreds', () => {
    for (const count of [0, 100, 200, 1000]) {
      expect(arabicCountForm(count), String(count)).toBe('other');
    }
  });

  it('reads the last component past a hundred, as the corpus’ own rule does', () => {
    // `arabicCharCountNoun` reads `count % 100`: 286 ends in 86, so the noun is
    // the accusative singular, not the plain one — «286 آيةً».
    expect(arabicCountForm(286)).toBe('many');
    expect(arabicCountForm(110)).toBe('few');
  });

  it('keeps the dual exact past a hundred', () => {
    // 102 is «102 آية», not «102 آيتان»: the noun follows the numeral, and the
    // remainder is arithmetic, not the sentence.
    expect(arabicCountForm(102)).toBe('other');
    expect(arabicCountForm(202)).toBe('other');
  });
});

describe('arabicCount', () => {
  it('substitutes the numeral into the form the count takes', () => {
    expect(arabicCount(286, AYAH)).toBe('286 آيةً');
    expect(arabicCount(43, AYAH)).toBe('43 آيةً');
    expect(arabicCount(7, AYAH)).toBe('7 آيات');
    expect(arabicCount(1, AYAH)).toBe('1 آية');
  });

  it('prints a form with no placeholder as it stands', () => {
    expect(arabicCount(2, AYAH)).toBe('آيتان');
  });

  it('groups a thousand the way every other read-only figure is grouped', () => {
    expect(arabicCount(1234, AYAH)).toBe('1,234 آيةً');
  });
});
