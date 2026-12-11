import { describe, it, expect } from 'vitest';

import {
  QURAN_PAGE_COUNT,
  marksForSurah,
  pageOf,
  pageOfStarts,
  pageRange,
  pageStart,
  pageStarts,
  type QuranPagesAsset,
} from '@/shared/contracts/quran-pages';

/**
 * The Mushaf boundaries as the reader consumes them (P5).
 *
 * The boundaries themselves are proved against the printed Mushaf by
 * `scripts/__tests__/quran-pages.test.mjs`; what is asserted here is the shape the
 * reader reads: which Ayat carry a mark, how two marks on one Ayah meet, and what a
 * jump control may ask for.
 */

const asset: QuranPagesAsset = {
  source: 'Tanzil Project (https://tanzil.net)',
  licence: 'Creative Commons Attribution 3.0',
  notice: 'public/quran/meta/NOTICE.txt',
  pages: [
    { n: 1, surah: 1, ayah: 1 },
    { n: 2, surah: 2, ayah: 1 },
    { n: 3, surah: 2, ayah: 6 },
  ],
  juzs: [
    { n: 1, surah: 1, ayah: 1 },
    { n: 2, surah: 2, ayah: 142 },
  ],
  hizbs: [
    { n: 1, surah: 1, ayah: 1 },
    { n: 2, surah: 2, ayah: 75 },
    { n: 3, surah: 2, ayah: 142 },
  ],
  sajdas: [{ surah: 7, ayah: 206, type: 'recommended' }],
};

describe('marksForSurah', () => {
  it('keeps only this sura’s Ayat', () => {
    const marks = marksForSurah(asset, 2);
    expect(Object.keys(marks)).toEqual(['1', '6', '75', '142']);
    expect(marks[1]).toEqual({ page: 2 });
    expect(marks[6]).toEqual({ page: 3 });
    expect(marks[75]).toEqual({ hizb: 2 });
  });

  it('lets two boundaries meet on one Ayah', () => {
    // Juz 2 and hizb 3 both open at 2:142 in the printed Mushaf.
    expect(marksForSurah(asset, 2)[142]).toEqual({ juz: 2, hizb: 3 });
  });

  it('answers an empty map for a sura with no boundary', () => {
    expect(marksForSurah(asset, 3)).toEqual({});
  });

  it('carries a sajda with its type', () => {
    expect(marksForSurah(asset, 7)[206]).toEqual({ sajda: 'recommended' });
  });
});

describe('pageStarts', () => {
  it('flattens the pages into pairs a client component can read by offset', () => {
    expect(pageStarts(asset)).toEqual([1, 1, 2, 1, 2, 6]);
  });
});

describe('pageStart', () => {
  it('answers the Ayah a page opens', () => {
    expect(pageStart(asset, 2)).toEqual({ n: 2, surah: 2, ayah: 1 });
    expect(pageStart(asset, 3)).toEqual({ n: 3, surah: 2, ayah: 6 });
  });

  it('refuses a page the Mushaf does not have', () => {
    expect(pageStart(asset, 0)).toBeNull();
    expect(pageStart(asset, QURAN_PAGE_COUNT + 1)).toBeNull();
    expect(pageStart(asset, 1.5)).toBeNull();
    expect(pageStart(asset, 999)).toBeNull();
  });
});

describe('pageRange', () => {
  it('ends a page where the next one opens, exclusive', () => {
    expect(pageRange(asset, 2)).toEqual({
      start: { n: 2, surah: 2, ayah: 1 },
      end: { n: 3, surah: 2, ayah: 6 },
    });
    expect(pageRange(asset, 1)).toEqual({
      start: { n: 1, surah: 1, ayah: 1 },
      end: { n: 2, surah: 2, ayah: 1 },
    });
  });

  it('leaves the last page open-ended', () => {
    // The asset is truncated here; the reader treats a missing successor as the
    // end of the Quran, which is the only place a page has no next opening.
    expect(pageRange(asset, 3)?.end).toBeNull();
  });

  it('refuses a page the Mushaf does not have', () => {
    expect(pageRange(asset, 0)).toBeNull();
    expect(pageRange(asset, QURAN_PAGE_COUNT + 1)).toBeNull();
  });
});

describe('pageOf', () => {
  it('answers the page an Ayah falls on', () => {
    expect(pageOf(asset, 1, 7)).toBe(1);
    expect(pageOf(asset, 2, 1)).toBe(2);
    expect(pageOf(asset, 2, 5)).toBe(2);
    expect(pageOf(asset, 2, 6)).toBe(3);
    expect(pageOf(asset, 2, 286)).toBe(3);
  });

  it('refuses an Ayah number that cannot exist', () => {
    expect(pageOf(asset, 2, 0)).toBeNull();
    expect(pageOf(asset, 0, 1)).toBeNull();
    expect(pageOf(asset, 2, 1.5)).toBeNull();
  });
});

describe('pageOfStarts', () => {
  it('answers the same page from the flat pairs a client is handed', () => {
    const starts = pageStarts(asset);
    expect(pageOfStarts(starts, 1, 7)).toBe(1);
    expect(pageOfStarts(starts, 2, 5)).toBe(2);
    expect(pageOfStarts(starts, 2, 6)).toBe(3);
  });

  it('refuses a start list that cannot hold the Ayah', () => {
    expect(pageOfStarts([], 2, 1)).toBeNull();
    expect(pageOfStarts([2, 1], 2, 0)).toBeNull();
  });
});
