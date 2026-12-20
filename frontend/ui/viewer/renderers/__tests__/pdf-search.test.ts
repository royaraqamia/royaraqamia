import { describe, expect, it } from 'vitest';

import {
  findPdfMatches,
  foldPdfText,
  normalizePdfQuery,
  pdfPageItemStrings,
  segmentPdfHighlights,
} from '../pdf-search';

describe('PDF search folding', () => {
  it('matches Arabic with or without diacritics and alef forms', () => {
    const page = 'مُحَمَّد أَحْمَد';
    const first = findPdfMatches(page, normalizePdfQuery('محمد'));
    expect(first).toHaveLength(1);
    expect(page.slice(first[0]!.start, first[0]!.end)).toBe('مُحَمَّد');
    const second = findPdfMatches(page, normalizePdfQuery('احمد'));
    expect(second).toHaveLength(1);
    expect(page.slice(second[0]!.start, second[0]!.end)).toBe('أَحْمَد');
  });

  it('collapses whitespace so a phrase crosses a PDF line break', () => {
    const page = 'the quick\n  brown fox';
    const ranges = findPdfMatches(page, normalizePdfQuery('quick brown'));
    expect(ranges).toHaveLength(1);
    expect(page.slice(ranges[0]!.start, ranges[0]!.end)).toBe('quick\n  brown');
  });

  it('is case-insensitive for Latin text and reports every match', () => {
    const ranges = findPdfMatches('Hello hello HELLO', normalizePdfQuery('hello'));
    expect(ranges).toHaveLength(3);
    expect(ranges.map((range) => range.start)).toEqual([0, 6, 12]);
  });

  it('keeps folded offsets pointing at the original code units', () => {
    const folded = foldPdfText('أَه');
    expect(folded.text).toBe('اه');
    expect(folded.starts[0]).toBe(0);
    expect(folded.ends[0]).toBe(1);
    expect(folded.starts[1]).toBe(2);
    expect(folded.ends[1]).toBe(3);
  });

  it('returns nothing for an empty query', () => {
    expect(findPdfMatches('anything', normalizePdfQuery('   '))).toEqual([]);
  });
});

describe('PDF search highlights', () => {
  it('clips one page match across two text runs', () => {
    const items = ['مستند ', 'مهم جدا'];
    const [item1, item2] = items;
    const pageText = `${item1}${item2}`;
    const [range] = findPdfMatches(pageText, normalizePdfQuery('مستند مهم'));
    expect(range).toBeDefined();
    const pageMatch = { ...range!, page: 1, id: 7 };
    const grouped = segmentPdfHighlights(items, [pageMatch]);
    expect(grouped[0]).toEqual([{ start: 0, end: 6, id: 7 }]);
    expect(grouped[1]).toEqual([{ start: 0, end: 3, id: 7 }]);
  });

  it('reads only string items from PDF text content', () => {
    expect(pdfPageItemStrings([{ str: 'a' }, { type: 'begin' }, { str: 'b' }, null])).toEqual([
      'a',
      'b',
    ]);
  });
});
