'use client';

import { useEffect, useState } from 'react';

import { AppProviders } from '../../app-providers';
import { PlainFrame } from '../../page-frame';
import {
  loadQuranIndex,
  loadQuranPages,
  loadSurah,
  loadSurahAudio,
  loadSurahTafsirRef,
} from '../../quran-data';
import { SurahReader } from '@/frontend/ui/quran/surah-reader';
import { marksForSurah, pageOf, type QuranAyahMarks } from '@/shared/contracts/quran-pages';
import type { Surah, SurahSummary } from '@/shared/contracts/quran';
import type { SurahTafsirRef } from '@/shared/contracts/quran-tafsir';

interface ReaderData {
  surah: Surah;
  summary: SurahSummary;
  audio: { ayahCount: number } | null;
  tafsir: SurahTafsirRef | null;
  marks?: Readonly<Record<number, QuranAyahMarks>>;
  pageHref: string | null;
}

/**
 * `/quran/[surah]` (#2505): one sura, from the bundle.
 *
 * The site's page is generated once per sura at build time (`app/quran/[surah]/
 * page.tsx`), because the text is vendored. One document serves all 114 suras in
 * the app target, so this reads the same files from the bundle's own copy and
 * hands `SurahReader` the same props the page computes — the same summary, the
 * same marks, the same Tafsir reference and the same printed-page door.
 *
 * The read is local (`quran-data.ts`), so it is quick enough that the screen
 * paints without a spinner; the frame is drawn while it lands, and a sura the
 * corpus does not have draws the frame alone rather than a lie.
 */
export function QuranSurahDocument({ number }: { number: number | null }) {
  const [data, setData] = useState<ReaderData | null>(null);

  useEffect(() => {
    if (number === null) return;
    let live = true;

    void (async () => {
      const [surah, index, audio, tafsir, pages] = await Promise.all([
        loadSurah(number),
        loadQuranIndex(),
        loadSurahAudio(number),
        loadSurahTafsirRef(number),
        loadQuranPages(),
      ]);
      const summary = index.surahs.find((candidate) => candidate.n === number) ?? null;
      if (!live || !surah || !summary) return;

      const printedPage = pages ? pageOf(pages, number, 1) : null;
      setData({
        surah,
        summary,
        audio,
        tafsir,
        marks: pages ? marksForSurah(pages, number) : undefined,
        pageHref: printedPage === null ? null : `/quran/page/${printedPage}`,
      });
    })().catch(() => {
      // A bundle without the text is a build defect, and there is no copy to
      // invent for it: the frame stays, and the next build carries the file.
    });

    return () => {
      live = false;
    };
  }, [number]);

  return (
    <AppProviders>
      <PlainFrame className="quran-faces">{data ? <SurahReader {...data} /> : null}</PlainFrame>
    </AppProviders>
  );
}
