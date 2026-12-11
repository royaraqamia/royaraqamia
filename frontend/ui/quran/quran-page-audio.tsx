'use client';

import { useReaderSurahs } from '@/frontend/state/quran/reader-surface';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { PlayerFloat } from './player-float';
import { quranPageScreenScope } from './quran-screen-scope';

interface QuranPageAudioProps {
  /** The printed page number, which is also what the assistant may cite. */
  page: number;
  /** The suras this page draws; the mini player steps aside for any of them. */
  surahs: readonly number[];
  /** The sura the page opens in, which is the one the float listens to. */
  surah: number;
  ayahCount: number;
  startAyah: number;
}

/**
 * The printed page's recitation control (ADR-0266).
 *
 * The float is the same one the sura page draws, bound to the sura the page opens
 * in and starting at the Ayah the page opens at. A page that crosses a sura
 * boundary plays the first sura to its end; continuing into the next one is a
 * queue the player does not have yet, and the float does not pretend it does.
 */
export function QuranPageAudio({ page, surahs, surah, ayahCount, startAyah }: QuranPageAudioProps) {
  useReaderSurahs(surahs);
  // Which printed page is open, for the assistant's snapshot (ADR-0181).
  useScreenScope(quranPageScreenScope(page));

  return <PlayerFloat surah={surah} ayahCount={ayahCount} startAyah={startAyah} />;
}
