'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { cachedPeaks } from '@/frontend/shared/chat-audio/peaks';
import { cn } from '@/frontend/shared/cn';
import {
  CHAT_AUDIO_SPEEDS,
  useChatAudio,
  type ChatAudioTrack,
} from '@/frontend/state/chats/chat-audio-context';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AttachmentChip } from './attachment-chip';
import { AudioScrubber } from '@/frontend/ui/chat-audio/audio-scrubber';
import { CHAT_FILE_PREVIEWS_COPY } from './chat-file-previews-copy';
import { previewTypeLabel } from './chat-preview-type';
import { revokePreviewUrl } from './video-first-frame';
import { VOICE_COPY } from './voice-copy';

const NO_SEEK = () => {};
const NO_PEAKS: readonly number[] = [];

/**
 * A piece of audio that is not a voice note (#2233): it plays where it sits and
 * carries the name and length a member needs before deciding to listen. It is
 * the same page-level player as the voice note, drawn as a card; the hidden
 * `<audio>` below only reads metadata, so the length is known before a press.
 */
export function ChatAudioCard({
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
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}) {
  const { track, status, positionMs, durationMs, speed, peaks, play, toggle, seek, setSpeed } =
    useChatAudio();
  const [url, setUrl] = useState<string | null>(null);
  const [metaDurationMs, setMetaDurationMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const resolved = useRef<string | null>(null);
  const activeRef = useRef(false);

  const active = track?.attachment.id === attachment.id;
  activeRef.current = active;
  const playing = active && status === 'playing';
  const shownDuration = active && durationMs > 0 ? durationMs : metaDurationMs;
  const shownPeaks = active ? peaks : (cachedPeaks(attachment.id) ?? NO_PEAKS);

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
    return <AttachmentChip attachment={attachment} label={label} onDownload={onDownload} />;
  }

  const control = cn(
    'grid h-8 w-8 shrink-0 place-items-center rounded-full',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );

  return (
    <div className="flex w-full min-w-56 flex-col gap-1.5 rounded-lg bg-background/20 p-2">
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

        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-digits text-[10px] font-bold opacity-70" dir="ltr">
            {previewTypeLabel(attachment.fileName, 'audio')}
          </span>
          <span className="truncate text-[11px]">{attachment.fileName}</span>
        </span>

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
          className={control}
        >
          <Download size={14} />
        </button>
      </div>

      <AudioScrubber
        peaks={shownPeaks}
        positionMs={active ? positionMs : 0}
        durationMs={shownDuration}
        onSeek={active ? seek : NO_SEEK}
        disabled={!active}
        label={attachment.fileName}
        height="h-5"
      />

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
