'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, FileText, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import {
  cachedPeaks,
  decodeChatAudio,
  fromWirePeaks,
  rememberPeaks,
} from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import {
  CHAT_AUDIO_SPEEDS,
  useChatAudio,
  type ChatAudioTrack,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { MediaPlayedButton, SleepTimerSelect } from '@/frontend/ui/chat-audio/audio-controls';
import { AUDIO_CONTROLS_COPY } from '@/frontend/ui/chat-audio/audio-controls-copy';
import {
  MediaLoadingPill,
  MediaTransferOverlay,
  type InlineTransferState,
} from './chat-inline-actions';
import { CHAT_FILE_PREVIEWS_COPY } from './chat-file-previews-copy';
import { VOICE_COPY } from './voice-copy';
import { revokePreviewUrl } from './video-first-frame';

const NO_PEAKS: readonly number[] = [];
const CHAT_AUDIO_ROOT_MARGIN = '200px 0px';
const SKIP_MS = 10_000;

/**
 * A piece of audio that is not a voice note (#2233): it plays where it
 * sits, in the voice note's shape — play, waveform, speed, ±10s and a sleep
 * timer — with the file's own name on a line above it. It is the same
 * page-level player as the voice note, drawn as a row.
 *
 * The URL, duration metadata and waveform decode wait for the row to come
 * near the scroll viewport or receive first intent (#2626): a long thread
 * should not mint a signed URL or decode audio for rows nobody has reached.
 */
export function ChatAudioCard({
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
  } = useChatAudio();
  const [url, setUrl] = useState<string | null>(null);
  const [metaDurationMs, setMetaDurationMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const [decodedPeaks, setDecodedPeaks] = useState<number[]>([]);
  const [near, setNear] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const resolved = useRef<string | null>(null);
  const activeRef = useRef(false);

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

  const control = cn(
    'grid h-8 w-8 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );
  const smallControl = cn(
    'grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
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
        {near && !url && !failed ? <MediaLoadingPill /> : null}
        <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
        {menu}
      </span>

      <div className="flex items-center gap-1.5">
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

        <button
          type="button"
          onClick={() => {
            if (active) seek(Math.max(0, positionMs - SKIP_MS));
          }}
          disabled={!active}
          aria-label={AUDIO_CONTROLS_COPY.backTen}
          title={AUDIO_CONTROLS_COPY.backTen}
          className={cn(smallControl, 'disabled:opacity-35')}
        >
          <RotateCcw size={11} aria-hidden="true" />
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

        <button
          type="button"
          onClick={() => {
            if (active) seek(positionMs + SKIP_MS);
          }}
          disabled={!active}
          aria-label={AUDIO_CONTROLS_COPY.forwardTen}
          title={AUDIO_CONTROLS_COPY.forwardTen}
          className={cn(smallControl, 'disabled:opacity-35')}
        >
          <RotateCw size={11} aria-hidden="true" />
        </button>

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
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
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
            className={cn(
              'grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
            )}
          >
            <FileText size={11} aria-hidden="true" />
          </button>
        )}
        <SleepTimerSelect
          value={sleepTimerMinutes}
          onChange={setSleepTimer}
          className="[&_select]:h-6 [&_select]:px-1 [&_select]:text-[10px]"
        />
        {onDownload ? (
          <button
            type="button"
            onClick={onDownload}
            aria-label={downloadLabel ?? VOICE_COPY.download}
            className={smallControl}
          >
            <Download size={12} aria-hidden="true" />
          </button>
        ) : null}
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
