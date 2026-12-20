import { foldArabic } from '@/frontend/shared/arabic-fold';

/**
 * In-document PDF search.
 *
 * The page is folded with the same Arabic rules as every other search in the
 * app, whitespace runs collapse to one space (so a phrase matches across a PDF
 * line break), and every folded character carries its span in the original
 * page text. That mapping is what lets the text layer highlight the exact
 * words on the canvas rather than a copy the reader cannot see.
 */
export interface FoldedPdfText {
  readonly text: string;
  /** Start offset in the source string for each folded UTF-16 code unit. */
  readonly starts: number[];
  /** End offset in the source string for each folded UTF-16 code unit. */
  readonly ends: number[];
}

export function foldPdfText(value: string): FoldedPdfText {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  let lastWasSpace = true;

  for (const char of value) {
    const folded = foldArabic(char);
    for (const out of folded) {
      if (/\s/.test(out)) {
        if (lastWasSpace) {
          // A collapsed run of spaces still belongs to the match before it.
          if (ends.length > 0 && text.endsWith(' ')) {
            ends[ends.length - 1] = offset + char.length;
          }
        } else {
          text += ' ';
          starts.push(offset);
          ends.push(offset + char.length);
          lastWasSpace = true;
        }
      } else {
        text += out;
        starts.push(offset);
        ends.push(offset + char.length);
        lastWasSpace = false;
      }
    }
    offset += char.length;
  }

  return { text, starts, ends };
}

export function normalizePdfQuery(query: string): string {
  return foldPdfText(query.trim()).text;
}

export interface PdfTextRange {
  readonly start: number;
  readonly end: number;
}

/** Every non-overlapping match of an already-normalised query in a page. */
export function findPdfMatches(pageText: string, normalizedQuery: string): PdfTextRange[] {
  if (!normalizedQuery) return [];
  const folded = foldPdfText(pageText);
  const ranges: PdfTextRange[] = [];
  let cursor = 0;

  while (cursor <= folded.text.length - normalizedQuery.length) {
    const found = folded.text.indexOf(normalizedQuery, cursor);
    if (found < 0) break;
    const last = found + normalizedQuery.length - 1;
    const start = folded.starts[found];
    const end = folded.ends[last];
    if (start !== undefined && end !== undefined && end > start) {
      ranges.push({ start, end });
    }
    cursor = found + normalizedQuery.length;
  }

  return ranges;
}

/** The strings a page's text items contribute, in content order. */
export function pdfPageItemStrings(items: readonly unknown[]): string[] {
  const strings: string[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const str = (item as { str?: unknown }).str;
    if (typeof str === 'string') strings.push(str);
  }
  return strings;
}

export interface PdfPageMatch extends PdfTextRange {
  readonly page: number;
  readonly id: number;
}

export interface PdfItemHighlight {
  readonly start: number;
  readonly end: number;
  readonly id: number;
}

/**
 * Clips page-level matches to each text-layer item, in item-local offsets.
 * A match that runs across two PDF text runs highlights in both.
 */
export function segmentPdfHighlights(
  itemStrings: readonly string[],
  matches: readonly PdfPageMatch[]
): PdfItemHighlight[][] {
  const grouped: PdfItemHighlight[][] = itemStrings.map(() => []);
  if (matches.length === 0) return grouped;

  let itemStart = 0;
  for (let index = 0; index < itemStrings.length; index += 1) {
    const itemEnd = itemStart + (itemStrings[index]?.length ?? 0);
    for (const match of matches) {
      const start = Math.max(match.start, itemStart);
      const end = Math.min(match.end, itemEnd);
      if (start < end) {
        grouped[index]!.push({ start: start - itemStart, end: end - itemStart, id: match.id });
      }
    }
    itemStart = itemEnd;
  }
  return grouped;
}
