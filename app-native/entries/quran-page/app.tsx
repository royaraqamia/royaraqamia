'use client';

import { useEffect, useState } from 'react';

import { AppProviders } from '../../app-providers';
import { PlainFrame } from '../../page-frame';
import { loadQuranIndex, loadQuranPages, loadSurah, loadSurahTafsirRef } from '../../quran-data';
import { QuranPage } from '@/frontend/ui/quran/quran-page';
import { buildQuranPage, type QuranPageContent } from '@/shared/contracts/quran-page';
import { pageRange, type QuranPagesAsset } from '@/shared/contracts/quran-pages';
import type { QuranIndex, Surah } from '@/shared/contracts/quran';
import type { SurahTafsirRef } from '@/shared/contracts/quran-tafsir';

/**
 * `/quran/page/[page]` (#2505): one printed page of the Mushaf.
 *
 * The site generates the 604 pages at build time (`app/quran/page/[page]/
 * page.tsx`) from the same boundaries. One document serves all of them here, so
 * it reads the boundaries, the suras the page crosses and their Tafsir
 * references from the bundle and calls the same `buildQuranPage` the server
 * loader calls (ADR-0266) — no second interpretation of what a page contains.
 */
export function QuranPageDocument({ number }: { number: number | null }) {
  const [data, setData] = useState<QuranPageContent | null>(null);

  useEffect(() => {
    if (number === null) return;
    let live = true;

    void (async () => {
      const pages = await loadQuranPages();
      if (!pages) return;
      const range = pageRange(pages, number);
      if (!range) return;

      const lastSurah = range.end ? range.end.surah : 114;
      const index = await loadQuranIndex();
      const result = await assemble(number, pages, index, range.start.surah, lastSurah);
      if (live && result !== null) setData(result);
    })().catch(() => {
      // A bundle without the page's text is a build defect: draw the frame and
      // let the next build carry the file, rather than inventing a page.
    });

    return () => {
      live = false;
    };
  }, [number]);

  return (
    <AppProviders>
      <PlainFrame className="quran-faces">{data ? <QuranPage page={data} /> : null}</PlainFrame>
    </AppProviders>
  );
}

/** The files a page crosses, read from the bundle, then the shared assembly. */
async function assemble(
  number: number,
  pages: QuranPagesAsset,
  index: QuranIndex,
  first: number,
  last: number
): Promise<QuranPageContent | null> {
  const surahs = new Map<number, Surah>();
  const tafsirs = new Map<number, SurahTafsirRef | null>();

  for (let surahNumber = first; surahNumber <= last; surahNumber += 1) {
    const surah = await loadSurah(surahNumber);
    if (!surah) return null;
    surahs.set(surahNumber, surah);
    tafsirs.set(surahNumber, await loadSurahTafsirRef(surahNumber));
  }

  return buildQuranPage({ number, pages, index, surahs, tafsirs });
}
