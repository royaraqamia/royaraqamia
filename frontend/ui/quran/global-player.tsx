'use client';

import { usePathname } from 'next/navigation';

import { useAudioFocusOwner } from '@/frontend/state/audio-focus';
import { useChatAudio } from '@/frontend/state/chats/chat-audio-context';
import { useQuranPlayer } from '@/frontend/state/quran/player-context';
import { PlayerBar } from './player-bar';
import { readerSurahFromPath } from './route';

/**
 * The mini player's one rule: it is shown when a recitation exists and this page
 * is not the sura it is playing. On that sura's reader the float already owns
 * the controls (ADR-0083), and two sets of them on one screen would be one too
 * many.
 *
 * A chat clip is the same rule one layer out: while a voice note or audio file
 * owns the sound, the recitation has been paused by audio focus and its bar
 * steps aside (ADR-0254). The owner is the last player that started, so a
 * paused chat clip still keeps the recitation's paused bar out of the way and
 * vice versa: one bar for the sound the member is working with.
 */
export function GlobalPlayer() {
  const pathname = usePathname();
  const { state } = useQuranPlayer();
  const { track: chatTrack, status: chatStatus } = useChatAudio();
  const owner = useAudioFocusOwner();
  const chatActive = chatTrack !== null && chatStatus !== 'error';

  if (owner === 'chat' && chatActive) return null;
  if (chatStatus === 'playing' || chatStatus === 'loading') return null;
  // A loaded but paused chat clip is still the member's current sound; without
  // a claim (a restored page) it is the one the bar should not cover.
  if (owner === null && chatActive) return null;
  if (state.surah === null) return null;
  if (readerSurahFromPath(pathname) === state.surah) return null;

  return <PlayerBar />;
}
