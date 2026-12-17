'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw } from 'lucide-react';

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
import { CHAT_FILE_PREVIEWS_COPY } from './chat-file-previews-copy';
import { VOICE_COPY } from './voice-copy';
import { revokePreviewUrl } from './video-first-frame';

const NO_SEEK = () => {};
const NO_PEAKS: readonly number[] = [];

/**
 * A piece of audio that is not a voice note (#2233): it plays where it
 * sits, in the voice note's shape — play, waveform, speed — with the file's own
 * name on a line above it, because an uploaded clip is named and a recording is
 * not. It is the same page-level player as the voice note, drawn as a row; the
 * hidden `<audio>` below only reads metadata, so the length is known before a
 * press.
 *
 * ADR-0254 keeps the explicit save beside the player: the row downloads its own
 * bytes rather than opening the full-screen reader, which would hand the clip
 * to a second player.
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
}: {
  conversationId: string;
  attachment: ChatAttachment;
  messageId: string;
  threadTitle: string;
  mine: boolean;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
  onDownload?: () => void;
  downloadLabel?: string;
}) {
  const { track, status, positionMs, durationMs, speed, peaks, play, toggle, seek, setSpeed } =
    useChatAudio();
  const [url, setUrl] = useState<string | null>(null);
  const [metaDurationMs, setMetaDurationMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const [decodedPeaks, setDecodedPeaks] = useState<number[]>([]);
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

  useEffect(() => {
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
  }, [attachment, conversationId, resolveUrl]);

  // Decode the waveform once the clip's URL exists, so a generated or older
  // audio card without stored peaks still shows its shape instead of flat bars.
  useEffect(() => {
    if (!url || knownPeaks.length > 0) return;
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
  }, [url, attachment.id, knownPeaks.length]);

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
    'grid h-8 w-8 shrink-0 place-items-center rounded-full',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );

  return (
    <div className="flex w-full min-w-52 flex-col gap-0.5">
      <span className="truncate text-[11px] leading-4" dir="auto">
        {attachment.fileName}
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
          onSeek={active ? seek : NO_SEEK}
          disabled={!active}
          label={attachment.fileName}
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

        {onDownload ? (
          <button
            type="button"
            onClick={onDownload}
            aria-label={downloadLabel ?? VOICE_COPY.download}
            className={cn(
              'grid size-7 shrink-0 place-items-center rounded-full',
              mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
            )}
          >
            <Download size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <audio
        src={url ?? undefined}
        preload="metadata"
        className="hidden"
        aria-hidden
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setMetaDurationMs(seconds * 1_000);
        }}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
