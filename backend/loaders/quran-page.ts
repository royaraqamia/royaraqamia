import 'server-only';

import { logger } from '@/backend/shared/logger';
import { loadQuranIndex, loadSurah } from '@/backend/loaders/quran';
import { loadQuranPages } from '@/backend/loaders/quran-pages';
import { loadSurahTafsirRef } from '@/backend/loaders/quran-tafsir';
import { buildQuranPage, type QuranPageContent } from '@/shared/contracts/quran-page';
import { pageRange } from '@/shared/contracts/quran-pages';
import type { Surah } from '@/shared/contracts/quran';
import type { SurahTafsirRef } from '@/shared/contracts/quran-tafsir';

/**
 * One printed page, ready to render (`/quran/page/[n]`, ADR-0266).
 *
 * This is the page's *read*: it turns the vendored files into the in-memory set
 * the assembly needs, and `buildQuranPage` (shared with the app target, #2505)
 * decides the contents. Reading a page costs two sura files in the worst case (a
 * page that opens in one sura and closes in the next), plus their Tafsir
 * references; everything is a committed asset, so this happens at build time for
 * the 604 static pages.
 */
export async function loadQuranPage(number: number): Promise<QuranPageContent | null> {
  const pages = await loadQuranPages();
  if (!pages) return null;

  const range = pageRange(pages, number);
  if (!range) return null;

  const { start, end } = range;
  const lastSurah = end ? end.surah : 114;
  const index = await loadQuranIndex();
  const surahs = new Map<number, Surah>();
  const tafsirs = new Map<number, SurahTafsirRef | null>();

  for (let surahNumber = start.surah; surahNumber <= lastSurah; surahNumber += 1) {
    const surah = await loadSurah(surahNumber);
    if (!surah) {
      // A boundary the text cannot hold is a build problem, not a reading one.
      logger.error('A Vendored page names a sura the text does not have', {
        page: number,
        surah: surahNumber,
      });
      return null;
    }
    surahs.set(surahNumber, surah);
    tafsirs.set(surahNumber, await loadSurahTafsirRef(surahNumber));
  }

  return buildQuranPage({ number, pages, index, surahs, tafsirs });
}
