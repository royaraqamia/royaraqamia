/**
 * One printed page, assembled from the vendored assets (`/quran/page/[n]`,
 * ADR-0266).
 *
 * The server renders the page from disk at build time (`backend/loaders/
 * quran-page.ts`) and the app target renders the same page from the same files
 * in the bundle (#2505). Both call {@link buildQuranPage}, so a page's contents
 * cannot disagree between the two clients: the boundaries, the sura headers and
 * the Tafsir references are decided here, once.
 *
 * The page's contents are exact: they are the Ayat between the opening this page
 * declares and the one the next page declares, in `pages.json`. The line setting
 * inside the page is the reader's, because the KFGQPC layout is unlicensed — so a
 * page never claims to be a facsimile, only the printed book's span of text.
 *
 * A page is not a sura: it can open mid-sura and close in the next, which is why
 * this returns segments rather than one blob of text. Each segment carries the
 * sura's header material (name, basmalah) and its own marks and Tafsir reference,
 * so the client can draw the boundary exactly where the book puts it.
 */

import type { QuranIndex, Surah } from './quran';
import { marksForSurah, pageRange, type QuranAyahMarks, type QuranPagesAsset } from './quran-pages';
import type { SurahTafsirRef } from './quran-tafsir';

export interface QuranPageSegment {
  surah: number;
  name: string;
  /** The sura's full Ayah count, which the recitation controls need. */
  ayahCount: number;
  /** Null for Al-Fatiha (its basmalah is Ayah 1) and At-Tawba (it has none). */
  bismillah: string | null;
  /** The first Ayah of this sura that falls on the page. */
  fromAyah: number;
  ayahs: readonly { ayah: number; text: string }[];
  /** The boundaries this segment's Ayat carry, keyed by Ayah number. */
  marks: Readonly<Record<number, QuranAyahMarks>>;
  /** Null when the edition has no file for this sura. */
  tafsir: SurahTafsirRef | null;
}

export interface QuranPageContent {
  number: number;
  segments: readonly QuranPageSegment[];
}

/** Everything a page's assembly reads, already in memory. */
export interface QuranPageInput {
  number: number;
  /** The vendored boundaries. */
  pages: QuranPagesAsset;
  /** The sura index, for the names a segment header draws. */
  index: QuranIndex;
  /** The suras the page crosses, by number. */
  surahs: ReadonlyMap<number, Surah>;
  /** Each crossed sura's Tafsir reference, by number. */
  tafsirs: ReadonlyMap<number, SurahTafsirRef | null>;
}

/**
 * The page, or null when the number names no page or a boundary the text cannot
 * hold. The caller decides what a null draws: the site's route is a 404, and the
 * app target's document is its own not-found face.
 */
export function buildQuranPage(input: QuranPageInput): QuranPageContent | null {
  const range = pageRange(input.pages, input.number);
  if (!range) return null;

  const { start, end } = range;
  const lastSurah = end ? end.surah : 114;
  const names = new Map(input.index.surahs.map((surah) => [surah.n, surah.name]));
  const segments: QuranPageSegment[] = [];

  for (let surahNumber = start.surah; surahNumber <= lastSurah; surahNumber += 1) {
    const surah = input.surahs.get(surahNumber);
    const name = names.get(surahNumber);
    if (!surah || !name) return null;

    const from = surahNumber === start.surah ? start.ayah : 1;
    const to = end && surahNumber === end.surah ? end.ayah - 1 : surah.ayahs.length;
    if (to < from) continue;

    const marks = marksForSurah(input.pages, surahNumber);
    const onPage: Record<number, QuranAyahMarks> = {};
    for (const [ayah, mark] of Object.entries(marks)) {
      const ayahNumber = Number(ayah);
      if (ayahNumber >= from && ayahNumber <= to) onPage[ayahNumber] = mark;
    }

    segments.push({
      surah: surahNumber,
      name,
      ayahCount: surah.ayahs.length,
      bismillah: surah.bismillah,
      fromAyah: from,
      ayahs: surah.ayahs.slice(from - 1, to).map((text, offset) => ({
        ayah: from + offset,
        text,
      })),
      marks: onPage,
      tafsir: input.tafsirs.get(surahNumber) ?? null,
    });
  }

  return { number: input.number, segments };
}
