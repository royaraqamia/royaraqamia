import { useEffect } from 'react';

/**
 * Which suras the open reader draws, for the one player's other view.
 *
 * The mini player hides on the reader of the sura it is playing (ADR-0083). A
 * sura page says that with its URL; a printed page (ADR-0266) can carry two suras
 * and its URL names neither, so it registers what it draws instead. The reader
 * clears the registration on unmount, so a closed page cannot keep the bar away.
 */

type Listener = () => void;

const NONE: readonly number[] = [];
const listeners = new Set<Listener>();

let current: readonly number[] = NONE;

function emit(): void {
  for (const listener of listeners) listener();
}

/** Registers the suras on screen; returns the cleanup that clears them. */
export function setReaderSurahs(surahs: readonly number[]): () => void {
  current = surahs;
  emit();
  return () => {
    if (current !== surahs) return;
    current = NONE;
    emit();
  };
}

export function subscribeReaderSurahs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readerSurahsSnapshot(): readonly number[] {
  return current;
}

export const NO_READER_SURAHS: readonly number[] = NONE;

/** Registers the suras a page draws while it is mounted. */
export function useReaderSurahs(surahs: readonly number[]): void {
  const key = surahs.join(',');
  useEffect(() => setReaderSurahs(surahs), [key]); // eslint-disable-line react-hooks/exhaustive-deps -- the key is the list
}
