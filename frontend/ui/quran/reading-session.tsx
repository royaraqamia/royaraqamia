'use client';

import { useCallback, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useQuranReader } from '@/frontend/state/quran/use-quran-reader';
import { QuranSyncStatus } from './sync-status';
import { isOutsideViewport, observeReadingLine, READER_SCROLL_QUIET_MS } from './reading-line';

/** How long the reader rests on an ayah before it is worth writing down. */
const POSITION_WRITE_DELAY_MS = 1200;

interface ReadingSessionProps {
  /** The sura being read; the position and every mark below belong to it. */
  surah: number;
  /** The Ayah the Recitation is playing, or null when nothing is playing. */
  playingAyah: number | null;
  /**
   * Whether to draw the sync line. A printed page holds two sessions (one per
   * sura it carries), and one status line is enough for the page (#2383).
   */
  showSync?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * The reader's own state for one sura: where they are in it, and which of its
 * ayat they marked (ADR-0056).
 *
 * The ayat themselves arrive as server-rendered children, so React never
 * re-renders them: marks are painted onto the buttons directly and one listener
 * on this container handles every ayah. A sura of 286 ayat therefore contributes
 * exactly one client component, and reading it needs no JavaScript at all.
 */
export function ReadingSession({
  surah,
  playingAyah,
  showSync = true,
  className,
  children,
}: ReadingSessionProps) {
  const reader = useQuranReader();
  const { ready, bookmarks, savePosition, toggleBookmark } = reader;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pendingRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastReaderScrollRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);

  /** Writes whatever ayah is pending, now. */
  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const ayah = pendingRef.current;
    pendingRef.current = null;
    if (ayah !== null) void savePosition(surah, ayah);
  }, [surah, savePosition]);

  // The line reports an ayah at a time; the position is only worth persisting
  // once the reader has settled on one.
  const note = useCallback(
    (ayah: number) => {
      pendingRef.current = ayah;
      if (timerRef.current !== null) return;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending !== null) void savePosition(surah, pending);
      }, POSITION_WRITE_DELAY_MS);
    },
    [surah, savePosition]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !ready) return;

    const stop = observeReadingLine(container, note);
    // A session can end by switching tabs rather than by scrolling, and that
    // last ayah is the one most worth resuming from.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stop();
      flush();
    };
  }, [ready, note, flush]);

  // The marks are painted imperatively because the buttons are children this
  // component did not render. It also means the visible state and the accessible
  // one cannot drift: the styling keys off `aria-pressed` itself.
  //
  // They stay disabled until the store is open, because before that nothing can
  // be saved — IndexedDB takes a moment, and may never arrive at all. A control
  // that silently does nothing is worse than one that says it cannot.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !ready) return;

    const marked = new Set(
      bookmarks.filter((bookmark) => bookmark.surah === surah).map((bookmark) => bookmark.ayah)
    );
    container.querySelectorAll<HTMLButtonElement>('[data-bookmark-ayah]').forEach((button) => {
      const ayah = Number(button.dataset.bookmarkAyah);
      button.disabled = false;
      button.setAttribute('aria-pressed', marked.has(ayah) ? 'true' : 'false');
    });
  }, [ready, bookmarks, surah]);

  useEffect(() => {
    const markReaderScroll = () => {
      if (Date.now() < programmaticScrollUntilRef.current) return;
      lastReaderScrollRef.current = Date.now();
    };

    window.addEventListener('scroll', markReaderScroll, { passive: true });
    window.addEventListener('wheel', markReaderScroll, { passive: true });
    window.addEventListener('touchmove', markReaderScroll, { passive: true });
    window.addEventListener('keydown', markReaderScroll);
    return () => {
      window.removeEventListener('scroll', markReaderScroll);
      window.removeEventListener('wheel', markReaderScroll);
      window.removeEventListener('touchmove', markReaderScroll);
      window.removeEventListener('keydown', markReaderScroll);
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.querySelectorAll<HTMLElement>('[data-ayah]').forEach((node) => {
      const isPlaying = playingAyah !== null && Number(node.dataset.ayah) === playingAyah;
      node.classList.toggle('quran-ayah-playing', isPlaying);
      if (isPlaying) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
    });
  }, [playingAyah]);

  useEffect(() => {
    if (playingAyah === null) return;
    const container = containerRef.current;
    if (!container) return;
    if (Date.now() - lastReaderScrollRef.current < READER_SCROLL_QUIET_MS) return;

    const node = container.querySelector<HTMLElement>(`[data-ayah="${playingAyah}"]`);
    if (!node) return;

    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    if (!isOutsideViewport(node.getBoundingClientRect(), viewportHeight)) return;
    if (typeof node.scrollIntoView !== 'function') return;

    programmaticScrollUntilRef.current = Date.now() + READER_SCROLL_QUIET_MS;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [playingAyah]);

  /** One listener for the whole sura, rather than a handler per ayah. */
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-bookmark-ayah]');
    if (!button) return;
    const ayah = Number(button.dataset.bookmarkAyah);
    if (!Number.isFinite(ayah)) return;
    void toggleBookmark(surah, ayah);
  };

  return (
    <div ref={containerRef} onClick={onClick} className={className}>
      {showSync ? <QuranSyncStatus reader={reader} /> : null}
      {children}
    </div>
  );
}
