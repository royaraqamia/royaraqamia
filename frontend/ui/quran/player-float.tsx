'use client';

import { useEffect, useState } from 'react';
import { Check, LoaderCircle, Pause, Play, Square, Trash2, TriangleAlert } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { byteSizeParts } from '@/frontend/shared/format-bytes';
import { useAudioFocusOwner } from '@/frontend/state/audio-focus';
import { useChatAudio } from '@/frontend/state/chats/chat-audio-context';
import { useQuranPlayer } from '@/frontend/state/quran/player-context';
import { QURAN_PLAYER_COPY } from './quran-player-copy';
import { usePlayerLift } from './player-lift';

/** The saved copy's cost in the words the app also draws, from one copy source. */
function savedSizeSentence(bytes: number): string {
  const parts = byteSizeParts(bytes);
  return (
    parts.unit === 'mb'
      ? QURAN_PLAYER_COPY.savedSizeMegabytes
      : QURAN_PLAYER_COPY.savedSizeKilobytes
  ).replace('{value}', parts.value);
}

interface PlayerFloatProps {
  surah: number;
  ayahCount: number;
  /**
   * The Ayah the page was opened at. A sura page opens at its first Ayah; a
   * printed page can open mid-sura, and listening should start there rather than
   * at the top of the sura (#2383).
   */
  startAyah?: number;
}

/**
 * The reader's recitation control (ADR-0083), now a view of the document's one
 * player rather than its owner.
 *
 * On its own sura it is play/pause, stop and the Ayah being played. On another
 * sura's page it is only "listen to this one": the sound already playing belongs
 * to the mini player beneath it, and this float must not pretend otherwise.
 */
export function PlayerFloat({ surah, ayahCount, startAyah = 1 }: PlayerFloatProps) {
  const { state, saved, savedBytes, keep, actions } = useQuranPlayer();
  const owner = useAudioFocusOwner();
  const { track: chatTrack } = useChatAudio();
  const chatOwns = owner === 'chat' || (owner === null && chatTrack !== null);
  const liftRef = usePlayerLift<HTMLElement>('float', !chatOwns);
  const [removeFailed, setRemoveFailed] = useState(false);
  const isActive = state.surah === surah;
  const isPlaying = isActive && state.status === 'playing';
  const isPaused = isActive && state.status === 'paused';
  const isBusy = isActive && state.status === 'loading';
  const isFaulted = isActive && (state.status === 'error' || state.status === 'offline');
  /** The mini player is showing the sura that is actually playing. */
  const barVisible = state.surah !== null && state.surah !== surah;

  const savedState = saved[surah];
  const keptBytes = savedBytes[surah] ?? 0;
  const keepState = keep[surah];

  // The reader opens on a sura this device may already hold; the mini player is
  // not on the page, so the float is the only place that can say so.
  useEffect(() => {
    actions.refreshSaved(surah, ayahCount);
  }, [actions, surah, ayahCount]);

  // A chat clip owns the sound (or is the restored, unclaimed clip): the
  // page-level chat float is the control the member sees, and this reader float
  // would be a second paused transport.
  if (chatOwns) return null;

  const label = isPlaying
    ? QURAN_PLAYER_COPY.pause
    : isPaused
      ? QURAN_PLAYER_COPY.resume
      : isBusy
        ? QURAN_PLAYER_COPY.loading
        : isFaulted
          ? QURAN_PLAYER_COPY.retry
          : QURAN_PLAYER_COPY.listen;

  const Icon = isPlaying ? Pause : isBusy ? LoaderCircle : isFaulted ? TriangleAlert : Play;

  const onPrimary = () => {
    if (!isActive) {
      void actions.play(surah, startAyah > 1 ? { ayah: startAyah } : undefined);
      return;
    }
    void actions.toggle();
  };

  const onRemove = () => {
    setRemoveFailed(false);
    void actions.remove(surah).then((removed) => setRemoveFailed(!removed));
  };

  const showCounter = isPlaying || isPaused;
  const hasCopy = savedState === 'complete' || savedState === 'partial';

  return (
    <section
      ref={liftRef}
      aria-label={QURAN_PLAYER_COPY.sectionLabel}
      // What this device holds for the sura, once that has been read. A browser
      // test waits on it rather than guessing when hydration finished.
      data-audio-state={savedState ?? 'unknown'}
      className={cn(
        'fixed inset-e-4 z-40 flex w-fit max-w-[calc(100vw-2rem)] flex-col items-end gap-1.5',
        barVisible
          ? 'bottom-[calc(6.5rem+var(--roy-safe-bottom))]'
          : 'bottom-[calc(3.5rem+var(--roy-safe-bottom))]'
      )}
    >
      <div className="flex items-center gap-2">
        {isPlaying || isPaused ? (
          <button
            type="button"
            onClick={() => actions.stop()}
            aria-label={QURAN_PLAYER_COPY.stop}
            title={QURAN_PLAYER_COPY.stop}
            className="inline-flex size-11 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground shadow-md shadow-foreground/10 transition-safe hover:border-border hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Square aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}

        <button
          type="button"
          onClick={onPrimary}
          disabled={isBusy}
          aria-label={label}
          title={label}
          className="inline-flex size-14 items-center justify-center rounded-full border border-white/20 bg-linear-to-r from-purple-600 via-violet-600 to-indigo-600 text-white shadow-[0_10px_30px_-10px_rgba(147,51,234,0.5)] transition-safe hover:from-purple-500 hover:via-violet-500 hover:to-indigo-500 hover:shadow-[0_15px_35px_-5px_rgba(147,51,234,0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
        >
          <Icon aria-hidden="true" className={cn('size-6', isBusy && 'animate-spin')} />
        </button>
      </div>

      {showCounter ? (
        <p
          aria-live="polite"
          className="rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] text-muted-foreground shadow-sm"
        >
          {QURAN_PLAYER_COPY.ayahLabel} <span className="font-heading">{state.ayah}</span>{' '}
          {QURAN_PLAYER_COPY.ofLabel} <span className="font-heading">{ayahCount}</span>
        </p>
      ) : null}

      {keepState?.phase === 'working' ? (
        <p
          aria-live="polite"
          className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] text-muted-foreground shadow-sm"
        >
          <LoaderCircle aria-hidden="true" className="size-3 animate-spin" />
          {QURAN_PLAYER_COPY.keepWorking} <span className="font-heading">{keepState.done}</span>{' '}
          {QURAN_PLAYER_COPY.ofLabel} <span className="font-heading">{keepState.total}</span>
        </p>
      ) : hasCopy ? (
        <div className="flex max-w-64 flex-wrap items-center justify-end gap-1.5">
          <p
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] shadow-sm',
              savedState === 'complete' ? 'font-bold text-primary' : 'text-muted-foreground'
            )}
          >
            {savedState === 'complete' ? <Check aria-hidden="true" className="size-3" /> : null}
            {savedState === 'complete'
              ? QURAN_PLAYER_COPY.savedComplete
              : QURAN_PLAYER_COPY.savedPartial}
          </p>
          {keptBytes > 0 ? (
            <p className="rounded-full border border-border/60 bg-card px-3 py-1 text-[11px] text-muted-foreground shadow-sm">
              {savedSizeSentence(keptBytes)}
            </p>
          ) : null}
          <button
            type="button"
            onClick={onRemove}
            aria-label={QURAN_PLAYER_COPY.remove}
            title={QURAN_PLAYER_COPY.remove}
            className="inline-flex size-8 items-center justify-center rounded-full border border-border/70 bg-card text-muted-foreground shadow-sm transition-safe hover:border-destructive/50 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      ) : isActive && state.status === 'offline' ? (
        <p className="max-w-64 rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[11px] text-destructive shadow-sm">
          {QURAN_PLAYER_COPY.offline}
        </p>
      ) : isActive && state.status === 'error' ? (
        <p className="max-w-64 rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[11px] text-destructive shadow-sm">
          {QURAN_PLAYER_COPY.error}
        </p>
      ) : null}

      {removeFailed ? (
        <p
          role="alert"
          className="max-w-64 rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[11px] text-destructive shadow-sm"
        >
          {QURAN_PLAYER_COPY.removeFailed}
        </p>
      ) : null}
    </section>
  );
}
