'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Expand, FileText, Pause, Play, RotateCcw } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import {
  cachedPeaks,
  decodeChatAudio,
  fromWirePeaks,
  rememberPeaks,
} from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import { markMediaPlayed } from '@/frontend/shared/media-progress';
import { useMediaProgress } from '@/frontend/shared/use-media-progress';
import {
  CHAT_AUDIO_SPEEDS,
  useChatAudio,
  type ChatAudioTrack,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { AUDIO_CONTROLS_COPY } from '@/frontend/ui/chat-audio/audio-controls-copy';
import {
  ChatInlineMenu,
  MediaLoadingPill,
  MediaTransferOverlay,
  type ChatMenuAction,
  type InlineTransferState,
} from './chat-inline-actions';
import { CHAT_FILE_PREVIEWS_COPY } from './chat-file-previews-copy';
import { VOICE_COPY } from './voice-copy';
import { revokePreviewUrl } from './video-first-frame';

const NO_PEAKS: readonly number[] = [];
const CHAT_AUDIO_ROOT_MARGIN = '200px 0px';

/**
 * A piece of audio that is not a voice note (#2233): it plays where it
 * sits, in the voice note's shape — play, waveform, speed and the clip's own
 * time row — with the file's own name on a line above it and secondary
 * actions in the shared overflow menu.
 */
export function ChatAudioCard({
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
  const { track, status, positionMs, durationMs, speed, peaks, play, toggle, seek, setSpeed } =
    useChatAudio();
  const [url, setUrl] = useState<string | null>(null);
  const [metaDurationMs, setMetaDurationMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const [decodedPeaks, setDecodedPeaks] = useState<number[]>([]);
  const [near, setNear] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const resolved = useRef<string | null>(null);
  const activeRef = useRef(false);
  const progress = useMediaProgress(attachment.id);
  const played = progress?.completed === true;

  const active = track?.attachment.id === attachment.id;
  activeRef.current = active;
  const playing = active && status === 'playing';
  const shownDuration = active && durationMs > 0 ? durationMs : metaDurationMs;
  const storedPeaks = fromWirePeaks(attachment.peaks);
  const knownPeaks =
    cachedPeaks(attachment.id) ?? (storedPeaks.length > 0 ? storedPeaks : NO_PEAKS);
  const shownPeaks =
    active && peaks.length > 0 ? peaks : knownPeaks.length > 0 ? knownPeaks : decodedPeaks;
  const transcriptText = transcript?.trim() ? transcript.trim() : null;

  // Read nothing until the row is near the viewport or the member reaches for it.
  useEffect(() => {
    if (near) return;
    const node = anchorRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: CHAT_AUDIO_ROOT_MARGIN }
    );
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setNear(true);
      return;
    }
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let live = true;
    const kickoff = window.setTimeout(() => {
      void (async () => {
        try {
          const source = resolveUrl
            ? await resolveUrl(attachment)
            : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null);
          if (!source) {
            if (live) setFailed(true);
            return;
          }
          resolved.current = source;
          if (live) setUrl(source);
        } catch {
          if (live) setFailed(true);
        }
      })();
    }, 0);

    return () => {
      live = false;
      window.clearTimeout(kickoff);
      // The page-level player may be reading this same blob after the row goes
      // away; revoking it would cut the sound off mid-clip.
      if (!activeRef.current) revokePreviewUrl(resolved.current);
      resolved.current = null;
    };
  }, [attachment, conversationId, resolveUrl, near]);

  // Decode the waveform once the clip's URL exists, so a generated or older
  // audio card without stored peaks still shows its shape instead of flat bars.
  useEffect(() => {
    if (!near || !url || knownPeaks.length > 0) return;
    let live = true;
    void decodeChatAudio(url).then((decoded) => {
      if (!live || !decoded) return;
      rememberPeaks(attachment.id, decoded.peaks);
      setDecodedPeaks(decoded.peaks);
      setMetaDurationMs((current) => (current > 0 ? current : decoded.durationMs));
    });
    return () => {
      live = false;
    };
  }, [near, url, attachment.id, knownPeaks.length]);

  function press(): void {
    setNear(true);
    if (active) {
      toggle();
      return;
    }
    void play({
      attachment,
      conversationId,
      messageId,
      threadTitle,
      kind: 'audio',
      mine,
      resolveUrl,
    } satisfies ChatAudioTrack);
  }

  function cycleSpeed(): void {
    const index = CHAT_AUDIO_SPEEDS.indexOf(speed as (typeof CHAT_AUDIO_SPEEDS)[number]);
    setSpeed(CHAT_AUDIO_SPEEDS[(index + 1) % CHAT_AUDIO_SPEEDS.length] ?? 1);
  }

  if (failed) {
    return (
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          void play({
            attachment,
            conversationId,
            messageId,
            threadTitle,
            kind: 'audio',
            mine,
            resolveUrl,
          });
        }}
        className="flex w-full min-w-52 items-center gap-1.5 rounded-lg bg-background/20 px-2 py-1 text-right text-[11px] hover:bg-background/30"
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

  const control = cn(
    'grid h-8 w-8 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );

  return (
    <div
      ref={anchorRef}
      onPointerEnter={() => setNear(true)}
      onFocusCapture={() => setNear(true)}
      onTouchStart={() => setNear(true)}
      className="flex w-full min-w-52 flex-col gap-1"
    >
      <span className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[11px] leading-4" dir="auto">
          {attachment.fileName}
        </span>
        {near && !url ? <MediaLoadingPill /> : null}
        <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
      </span>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={press}
          aria-label={
            playing ? CHAT_FILE_PREVIEWS_COPY.pauseAudio : CHAT_FILE_PREVIEWS_COPY.playAudio
          }
          aria-pressed={playing}
          className={control}
        >
          {playing ? <Pause size={14} /> : <Play size={14} className="translate-x-0.5" />}
        </button>

        <AudioScrubber
          peaks={shownPeaks}
          positionMs={active ? positionMs : 0}
          durationMs={shownDuration}
          onSeek={active ? seek : () => {}}
          disabled={!active}
          label={attachment.fileName}
          bars={28}
          tone={mine ? 'onPrimary' : 'default'}
          className="min-w-0 flex-1"
        />

        <ChatInlineMenu
          tone={mine ? 'onPrimary' : 'default'}
          label={attachment.fileName}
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

      <audio
        src={near ? (url ?? undefined) : undefined}
        preload={near ? 'metadata' : 'none'}
        className="hidden"
        aria-hidden
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setMetaDurationMs(seconds * 1_000);
        }}
        onError={() => {
          if (near) setFailed(true);
        }}
      />
    </div>
  );
}
