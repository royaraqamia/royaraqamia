import { describe, expect, it } from 'vitest';

import { foldArabic } from '../arabic-fold';

describe('foldArabic', () => {
  it('drops the marks a member does not type', () => {
    expect(foldArabic('طبيب أَسْنان')).toBe(foldArabic('طبيب اسنان'));
    expect(foldArabic('مُحَمَّد')).toBe('محمد');
  });

  it('settles the alef, ya, ta and hamza forms', () => {
    expect(foldArabic('أحمد')).toBe(foldArabic('احمد'));
    expect(foldArabic('إسلام')).toBe(foldArabic('اسلام'));
    expect(foldArabic('آية')).toBe(foldArabic('ايه'));
    expect(foldArabic('مصطفى')).toBe(foldArabic('مصطفي'));
    expect(foldArabic('مؤمن')).toBe(foldArabic('مومن'));
    expect(foldArabic('سائل')).toBe(foldArabic('سايل'));
  });

  it('folds a Latin handle whatever case it was typed in', () => {
    expect(foldArabic('Sara_Dev')).toBe('sara_dev');
  });

  it('leaves an empty or already-folded value alone', () => {
    expect(foldArabic('')).toBe('');
    expect(foldArabic('نور')).toBe('نور');
  });
});
