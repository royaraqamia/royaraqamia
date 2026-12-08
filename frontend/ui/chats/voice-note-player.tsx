'use client';

import { useEffect, useRef } from 'react';
import { Download, Pause, Play } from 'lucide-react';

import { cachedPeaks } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import {
  CHAT_AUDIO_SPEEDS,
  estimatedAudioDurationMs,
  useChatAudio,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { VOICE_COPY } from './voice-copy';

const NO_SEEK = () => {};
const NO_PEAKS: readonly number[] = [];

/**
 * A received voice note (ADR-0127): play, seek, speed and the clip's own shape.
 *
 * The bubble is a view of the page-level player now, not a player of its own.
 * That is what lets the sound survive a route change: the `<audio>` element (or
 * the Android service) lives beside the layout, while this row comes and goes
 * with the thread. The signed URL is still asked for on the first press rather
 * than on render, and the peaks are decoded once into a cache both the bubble
 * and the floating bar draw from.
 */
export function VoiceNotePlayer({
  conversationId,
  attachment,
  messageId,
  threadTitle,
  mine,
  label,
  onDownload,
  resolveUrl,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  messageId: string;
  threadTitle: string;
  mine: boolean;
  /** The download control's name, because a button has to say the file. */
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  /**
   * Where this note's bytes come from (#1033): a queued note is still on the
   * device, so the thread hands its blob URL here instead of asking the server.
   */
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}) {
  const {
    track,
    status,
    positionMs,
    durationMs,
    speed,
    peaks,
    play,
    toggle,
    seek,
    setSpeed,
    registerBubble,
  } = useChatAudio();
  const rootRef = useRef<HTMLDivElement | null>(null);

  const active = track?.attachment.id === attachment.id;
  const playing = active && status === 'playing';
  const failed = active && status === 'error';
  const shownDuration = active ? durationMs : estimatedAudioDurationMs(attachment);
  const shownPosition = active ? positionMs : 0;
  const shownPeaks = active ? peaks : (cachedPeaks(attachment.id) ?? NO_PEAKS);

  // The page-level float steps aside only for the bubble that is actually on
  // screen, and only while it is the clip playing.
  useEffect(() => {
    if (!active) return;
    return registerBubble(attachment.id, rootRef.current);
  }, [active, attachment.id, registerBubble]);

  function press(): void {
    if (active) {
      toggle();
      return;
    }
    void play({
      attachment,
      conversationId,
      messageId,
      threadTitle,
      kind: 'voice',
      mine,
      resolveUrl,
    });
  }

  function cycleSpeed(): void {
    const index = CHAT_AUDIO_SPEEDS.indexOf(speed as (typeof CHAT_AUDIO_SPEEDS)[number]);
    setSpeed(CHAT_AUDIO_SPEEDS[(index + 1) % CHAT_AUDIO_SPEEDS.length] ?? 1);
  }

  if (failed) {
    return (
      <button
        type="button"
        onClick={() => onDownload(attachment)}
        className="flex w-full items-center gap-1.5 rounded-lg bg-background/20 px-2 py-1 text-right text-[11px] hover:bg-background/30"
      >
        <Download size={12} className="shrink-0" />
        <span className="truncate">{VOICE_COPY.loadFailed}</span>
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      data-chat-audio-bubble={attachment.id}
      className="flex min-w-52 items-center gap-2"
    >
      <button
        type="button"
        onClick={press}
        aria-label={playing ? VOICE_COPY.pause : VOICE_COPY.play}
        aria-pressed={playing}
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-full',
          mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
        )}
      >
        {playing ? <Pause size={14} /> : <Play size={14} className="translate-x-0.5" />}
      </button>

      <AudioScrubber
        peaks={shownPeaks}
        positionMs={shownPosition}
        durationMs={shownDuration}
        onSeek={active ? seek : NO_SEEK}
        disabled={!active}
        label={VOICE_COPY.voiceNote}
        bars={32}
        tone={mine ? 'onPrimary' : 'default'}
        className="flex-1"
      />

      <button
        type="button"
        onClick={cycleSpeed}
        aria-label={VOICE_COPY.speed}
        className={cn(
          'font-digits shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums',
          mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
        )}
      >
        {speed}x
      </button>

      <button
        type="button"
        onClick={() => onDownload(attachment)}
        aria-label={label}
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-full',
          mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
        )}
      >
        <Download size={14} />
      </button>
    </div>
  );
}
