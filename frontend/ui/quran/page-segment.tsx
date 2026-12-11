'use client';

import type { ReactNode } from 'react';

import { useQuranPlayer } from '@/frontend/state/quran/player-context';
import { ReadingSession } from './reading-session';

/**
 * One sura's run of a printed page, with the reader's own state (ADR-0266).
 *
 * A page can carry the tail of one sura and the head of the next, so the page
 * mounts one session per sura rather than one for the whole page: a Bookmark and
 * a Reading position belong to (sura, Ayah), and the session's paint of the saved
 * mark and the playing Ayah is already written against that pair.
 *
 * The text stays the server's children, so this adds the session and nothing that
 * re-renders the Ayat.
 */
export function PageSegment({ surah, children }: { surah: number; children: ReactNode }) {
  const { state } = useQuranPlayer();
  const playing =
    state.surah === surah && (state.status === 'playing' || state.status === 'paused')
      ? state.ayah
      : null;

  return (
    <ReadingSession surah={surah} playingAyah={playing} showSync={false}>
      {children}
    </ReadingSession>
  );
}
