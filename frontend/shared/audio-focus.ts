'use client';

/**
 * One audio surface at a time.
 *
 * The recitation and chat audio are separate players with separate engines, but
 * a member hears one of them: starting either pauses the other. Keeping that
 * rule here rather than in each player means a third sound added later claims
 * focus the same way instead of teaching both players about it.
 *
 * A claim is a start, not a state. The winner pauses the previous owner; the
 * previous owner does not resume by itself when the winner stops, which is the
 * same behaviour as closing one audio app and finding the other still paused.
 */

export type AudioFocusOwner = 'recitation' | 'chat' | 'recording';

type Pause = () => void;

let owner: AudioFocusOwner | null = null;
const paused: Record<AudioFocusOwner, Set<Pause>> = {
  recitation: new Set(),
  chat: new Set(),
  // The recorder is a microphone, not a speaker, but it still needs the room:
  // a recitation or a note must not play into the clip.
  recording: new Set(),
};
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Take the sound: every other owner is asked to pause. */
export function claimAudioFocus(next: AudioFocusOwner): void {
  if (owner === next) return;
  const previous = owner;
  owner = next;
  if (previous !== null) {
    for (const pause of paused[previous]) pause();
  }
  notify();
}

/** Let go without pausing anybody: the sound simply stops. */
export function releaseAudioFocus(who: AudioFocusOwner): void {
  if (owner !== who) return;
  owner = null;
  notify();
}

/**
 * What a player does when someone else takes the sound. The returned function
 * removes the listener; a component that unmounts must call it, or a later
 * claim would call into a dead element.
 */
export function onAudioFocusLost(who: AudioFocusOwner, pause: Pause): () => void {
  paused[who].add(pause);
  return () => {
    paused[who].delete(pause);
  };
}

/** The current owner, for tests and for a player that wakes up late. */
export function audioFocusOwner(): AudioFocusOwner | null {
  return owner;
}

/** The owner is a value the shell can render from, not just a command bus. */
export function subscribeAudioFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests only: forget every claim and listener. */
export function resetAudioFocus(): void {
  owner = null;
  paused.recitation.clear();
  paused.chat.clear();
  paused.recording.clear();
  listeners.clear();
}
