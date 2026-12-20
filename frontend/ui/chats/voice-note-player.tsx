'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, FileText, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';

import { cachedPeaks, fromWirePeaks } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import {
  CHAT_AUDIO_SPEEDS,
  estimatedAudioDurationMs,
  useChatAudio,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { MediaPlayedButton, SleepTimerSelect } from '@/frontend/ui/chat-audio/audio-controls';
import { AUDIO_CONTROLS_COPY } from '@/frontend/ui/chat-audio/audio-controls-copy';
import { MediaTransferOverlay, type InlineTransferState } from './chat-inline-actions';
import { VOICE_COPY } from './voice-copy';

const NO_PEAKS: readonly number[] = [];
const SKIP_MS = 10_000;

/**
 * A received voice note (ADR-0127): play, seek, speed, ±10s and the clip's own
 * shape, plus a transcript toggle when the message carries its words.
 *
 * The bubble is a view of the page-level player now, not a player of its own.
 * That is what lets the sound survive a route change: the `<audio>` element (or
 * the Android service) lives beside the layout, while this row comes and goes
 * with the thread. The signed URL is still asked for on the first press rather
 * than on render, and the peaks are read from the row or decoded once
 * into a cache both the bubble and the floating bar draw from.
 */
export function VoiceNotePlayer({
  conversationId,
  attachment,
  messageId,
  threadTitle,
  mine,
  resolveUrl,
  onDownload,
  downloadLabel,
  transcript,
  menu,
  transferState,
  onRetryTransfer,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  messageId: string;
  threadTitle: string;
  mine: boolean;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
  onDownload?: () => void;
  downloadLabel?: string;
  transcript?: string | null;
  menu?: ReactNode;
  transferState?: InlineTransferState;
  onRetryTransfer?: () => void;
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
    sleepTimerMinutes,
    setSleepTimer,
    registerBubble,
  } = useChatAudio();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  const active = track?.attachment.id === attachment.id;
  const playing = active && status === 'playing';
  const failed = active && status === 'error';
  const shownDuration = active ? durationMs : estimatedAudioDurationMs(attachment);
  const shownPosition = active ? positionMs : 0;
  const storedPeaks = fromWirePeaks(attachment.peaks);
  const knownPeaks =
    cachedPeaks(attachment.id) ?? (storedPeaks.length > 0 ? storedPeaks : NO_PEAKS);
  const shownPeaks = active && peaks.length > 0 ? peaks : knownPeaks;
  const transcriptText = transcript?.trim() ? transcript.trim() : null;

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
        onClick={press}
        className="flex w-full items-center gap-1.5 rounded-lg bg-background/20 px-2 py-1 text-right text-[11px] hover:bg-background/30"
      >
        <RotateCcw size={12} className="shrink-0" />
        <span className="truncate">
          {VOICE_COPY.loadFailed} · {VOICE_COPY.retry}
        </span>
      </button>
    );
  }

  const smallControl = cn(
    'grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );

  return (
    <div ref={rootRef} data-chat-audio-bubble={attachment.id} className="flex flex-col gap-0.5">
      <div className="flex min-w-52 items-center gap-2">
        <button
          type="button"
          onClick={press}
          aria-label={playing ? VOICE_COPY.pause : VOICE_COPY.play}
          aria-pressed={playing}
          className={cn(
            'grid h-8 w-8 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
          )}
        >
          {playing ? <Pause size={14} /> : <Play size={14} className="translate-x-0.5" />}
        </button>

        <AudioScrubber
          peaks={shownPeaks}
          positionMs={shownPosition}
          durationMs={shownDuration}
          onSeek={active ? seek : () => {}}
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
            'font-digits shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
          )}
        >
          {speed}x
        </button>

        {onDownload ? (
          <button
            type="button"
            onClick={onDownload}
            aria-label={downloadLabel ?? VOICE_COPY.download}
            className={cn(
              'grid size-7 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
            )}
          >
            <Download size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
        <button
          type="button"
          disabled={!active}
          onClick={() => {
            if (active) seek(Math.max(0, positionMs - SKIP_MS));
          }}
          aria-label={AUDIO_CONTROLS_COPY.backTen}
          title={AUDIO_CONTROLS_COPY.backTen}
          className={cn(smallControl, 'disabled:opacity-35')}
        >
          <RotateCcw size={11} aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={!active}
          onClick={() => {
            if (active) seek(positionMs + SKIP_MS);
          }}
          aria-label={AUDIO_CONTROLS_COPY.forwardTen}
          title={AUDIO_CONTROLS_COPY.forwardTen}
          className={cn(smallControl, 'disabled:opacity-35')}
        >
          <RotateCw size={11} aria-hidden="true" />
        </button>
        <MediaPlayedButton
          id={attachment.id}
          className="size-6"
          onToggled={(nowPlayed) => {
            if (!nowPlayed && active) seek(0);
          }}
        />
        {transcriptText && (
          <button
            type="button"
            onClick={() => setShowTranscript((current) => !current)}
            aria-label={
              showTranscript
                ? AUDIO_CONTROLS_COPY.transcriptHide
                : AUDIO_CONTROLS_COPY.transcriptShow
            }
            aria-expanded={showTranscript}
            title={
              showTranscript
                ? AUDIO_CONTROLS_COPY.transcriptHide
                : AUDIO_CONTROLS_COPY.transcriptShow
            }
            className={smallControl}
          >
            <FileText size={11} aria-hidden="true" />
          </button>
        )}
        <SleepTimerSelect
          value={sleepTimerMinutes}
          onChange={setSleepTimer}
          className="[&_select]:h-6 [&_select]:px-1 [&_select]:text-[10px]"
        />
        <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
        {menu}
      </div>

      {transcriptText && showTranscript ? (
        <p
          dir="auto"
          className="whitespace-pre-wrap rounded-lg bg-background/20 px-2 py-1 text-[11px] leading-relaxed"
        >
          {transcriptText}
        </p>
      ) : null}
    </div>
  );
}
