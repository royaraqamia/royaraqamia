import 'server-only';

import { logger } from '@/backend/shared/logger';
import { loadQuranIndex, loadSurah } from '@/backend/loaders/quran';
import { loadQuranPages } from '@/backend/loaders/quran-pages';
import { loadSurahTafsirRef } from '@/backend/loaders/quran-tafsir';
import { marksForSurah, pageRange, type QuranAyahMarks } from '@/shared/contracts/quran-pages';
import type { SurahTafsirRef } from '@/shared/contracts/quran-tafsir';

/**
 * One printed page, ready to render (`/quran/page/[n]`, ADR-0266).
 *
 * The page's contents are exact: they are the Ayat between the opening this page
 * declares and the one the next page declares, in `public/quran/meta/pages.json`.
 * The line setting inside the page is the reader's, because the KFGQPC layout is
 * unlicensed — so a page never claims to be a facsimile, only the printed book's
 * span of text.
 *
 * A page is not a sura: it can open mid-sura and close in the next, which is why
 * this returns segments rather than one blob of text. Each segment carries the
 * sura's header material (name, basmalah) and its own marks and Tafsir reference,
 * so the client can draw the boundary exactly where the book puts it.
 */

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

/**
 * The page, or null when the number names no page or this build has no
 * boundaries. The caller decides whether that is a `notFound()`.
 *
 * Reading a page costs two sura files in the worst case (a page that opens in one
 * sura and closes in the next), plus their Tafsir references; everything is a
 * committed asset, so this happens at build time for the 604 static pages.
 */
export async function loadQuranPage(number: number): Promise<QuranPageContent | null> {
  const asset = await loadQuranPages();
  if (!asset) return null;

  const range = pageRange(asset, number);
  if (!range) return null;

  const { start, end } = range;
  const lastSurah = end ? end.surah : 114;
  const index = await loadQuranIndex();
  const names = new Map(index.surahs.map((surah) => [surah.n, surah.name]));
  const segments: QuranPageSegment[] = [];

  for (let surahNumber = start.surah; surahNumber <= lastSurah; surahNumber += 1) {
    const surah = await loadSurah(surahNumber);
    const name = names.get(surahNumber);
    if (!surah || !name) {
      // A boundary the text cannot hold is a build problem, not a reading one.
      logger.error('A Vendored page names a sura the text does not have', {
        page: number,
        surah: surahNumber,
      });
      return null;
    }

    const from = surahNumber === start.surah ? start.ayah : 1;
    const to = end && surahNumber === end.surah ? end.ayah - 1 : surah.ayahs.length;
    if (to < from) continue;

    const marks = marksForSurah(asset, surahNumber);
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
      tafsir: await loadSurahTafsirRef(surahNumber),
    });
  }

  return { number, segments };
}
