'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Expand, FileText, Pause, Play, RotateCcw } from 'lucide-react';

import { cachedPeaks, fromWirePeaks } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import { markMediaPlayed } from '@/frontend/shared/media-progress';
import { useMediaProgress } from '@/frontend/shared/use-media-progress';
import {
  CHAT_AUDIO_SPEEDS,
  estimatedAudioDurationMs,
  useChatAudio,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { AUDIO_CONTROLS_COPY } from '@/frontend/ui/chat-audio/audio-controls-copy';
import {
  ChatInlineMenu,
  MediaTransferOverlay,
  type ChatMenuAction,
  type InlineTransferState,
} from './chat-inline-actions';
import { VOICE_COPY } from './voice-copy';

const NO_PEAKS: readonly number[] = [];

/**
 * A received voice note (ADR-0127): play, seek and the clip's own shape.
 *
 * The bubble stays the WhatsApp/Telegram first state — play/pause, waveform
 * and its time — with every secondary action (forward, save, jump, transcript,
 * played state, speed, opening the full player) behind one overflow menu. The
 * bubble is a view of the page-level player, not a player of its own: the
 * sound survives a route change while this row comes and goes with the thread.
 */
export function VoiceNotePlayer({
  conversationId,
  attachment,
  messageId,
  threadTitle,
  mine,
  resolveUrl,
  onDownload,
  onOpen,
  onForward,
  onJump,
  transcript,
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
  onOpen?: () => void;
  onForward?: () => void;
  onJump?: () => void;
  transcript?: string | null;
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
    registerBubble,
  } = useChatAudio();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const progress = useMediaProgress(attachment.id);
  const played = progress?.completed === true;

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

  const actions: ChatMenuAction[] = [];
  if (onOpen) {
    actions.push({
      key: 'open',
      label: VOICE_COPY.openPlayer,
      icon: <Expand size={14} aria-hidden="true" />,
      onSelect: onOpen,
    });
  }
  if (transcriptText) {
    actions.push({
      key: 'transcript',
      label: showTranscript
        ? AUDIO_CONTROLS_COPY.transcriptHide
        : AUDIO_CONTROLS_COPY.transcriptShow,
      icon: <FileText size={14} aria-hidden="true" />,
      onSelect: () => setShowTranscript((current) => !current),
      pressed: showTranscript,
    });
  }
  actions.push({
    key: 'played',
    label: played ? AUDIO_CONTROLS_COPY.markUnplayed : AUDIO_CONTROLS_COPY.markPlayed,
    icon: played ? (
      <CheckCircle2 size={14} aria-hidden="true" />
    ) : (
      <Circle size={14} aria-hidden="true" />
    ),
    onSelect: () => {
      markMediaPlayed(attachment.id, !played);
      if (played && active) seek(0);
    },
    pressed: played,
  });
  actions.push({
    key: 'speed',
    label: `${AUDIO_CONTROLS_COPY.speed} ${speed}x`,
    icon: (
      <span className="font-digits w-3.5 text-center text-[11px]" aria-hidden="true">
        {speed}x
      </span>
    ),
    onSelect: cycleSpeed,
  });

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

        <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
        <ChatInlineMenu
          tone={mine ? 'onPrimary' : 'default'}
          label={VOICE_COPY.voiceNote}
          onSave={onDownload}
          onForward={onForward}
          onJump={onJump}
          actions={actions}
        />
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
