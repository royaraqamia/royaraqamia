'use client';

import { useSyncExternalStore } from 'react';

import {
  audioFocusOwner,
  subscribeAudioFocus,
  type AudioFocusOwner,
} from '@/frontend/shared/audio-focus';

/** Which player currently owns the sound, as a value the shell can render. */
export function useAudioFocusOwner(): AudioFocusOwner | null {
  return useSyncExternalStore(subscribeAudioFocus, audioFocusOwner, () => null);
}
