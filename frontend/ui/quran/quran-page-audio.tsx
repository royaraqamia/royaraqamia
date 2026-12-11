'use client';

import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { useQuranPlayer } from '@/frontend/state/quran/player-context';
import { PlayerFloat } from './player-float';
import { quranPageScreenScope } from './quran-screen-scope';

interface QuranPageAudioProps {
  /** The printed page number, which is also what the assistant may cite. */
  page: number;
  /** The sura the page opens in, which is the one the float listens to. */
  surah: number;
  ayahCount: number;
  startAyah: number;
}

/**
 * The printed page's recitation control (ADR-0266).
 *
 * The float is the same one the sura page draws, bound to the sura the page opens
 * in and starting at the Ayah the page opens at. While that sura is the one
 * playing, the app's mini player is the transport instead: a page URL names no
 * sura, so the mini player does not step aside for it, and two sets of controls
 * on one screen would be one too many (ADR-0083). The reader sees one transport,
 * and the page does not need a piece of the root layout to say which sura it is.
 *
 * A page that crosses a sura boundary plays the first sura to its end; continuing
 * into the next one is a queue the player does not have yet, and the float does
 * not pretend it does.
 */
export function QuranPageAudio({ page, surah, ayahCount, startAyah }: QuranPageAudioProps) {
  const { state } = useQuranPlayer();
  // Which printed page is open, for the assistant's snapshot (ADR-0181).
  useScreenScope(quranPageScreenScope(page));

  const miniPlayerOwns = state.surah === surah;
  if (miniPlayerOwns) return null;

  return <PlayerFloat surah={surah} ayahCount={ayahCount} startAyah={startAyah} />;
}
