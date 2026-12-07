'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Maximize2, Pause, Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { cn } from '@/frontend/shared/cn';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { AttachmentChip } from './attachment-chip';
import { CHAT_FILE_PREVIEWS_COPY } from './chat-file-previews-copy';
import { previewTypeLabel } from './chat-preview-type';
import { revokePreviewUrl } from './video-first-frame';
import { formatVoiceDuration } from './voice-copy';

/**
 * A piece of audio that is not a voice note (#2233): it plays where it sits and
 * carries the name and length a member needs before deciding to open it. The
 * voice note's waveform player stays untouched — this is the card for music,
 * recordings and everything else the viewer calls audio.
 */
export function ChatAudioCard({
  conversationId,
  attachment,
  mine,
  label,
  onDownload,
  onOpen,
  resolveUrl,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  mine: boolean;
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const resolved = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    const element = audioRef.current;
    // Metadata is cheap, but it is still a network read: let the row paint first.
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
      if (element && !element.paused && element.getAttribute('src')) element.pause();
      revokePreviewUrl(resolved.current);
      resolved.current = null;
    };
  }, [attachment, conversationId, resolveUrl]);

  async function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      return;
    }
    try {
      await audio.play();
    } catch {
      setFailed(true);
    }
  }

  if (failed) {
    return (
      <AttachmentChip
        attachment={attachment}
        label={label}
        onDownload={onDownload}
        onOpen={onOpen}
      />
    );
  }

  const control = cn(
    'grid h-8 w-8 shrink-0 place-items-center rounded-full',
    mine ? 'bg-primary-foreground/20' : 'bg-foreground/10'
  );

  return (
    <div className="flex w-full min-w-56 items-center gap-2 rounded-lg bg-background/20 p-2">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={
          playing ? CHAT_FILE_PREVIEWS_COPY.pauseAudio : CHAT_FILE_PREVIEWS_COPY.playAudio
        }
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

      <span className="font-digits shrink-0 text-[10px] tabular-nums opacity-70" dir="ltr">
        {formatVoiceDuration(durationMs)}
      </span>

      {onOpen ? (
        <button
          type="button"
          onClick={() => onOpen(attachment)}
          aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}`}
          className={control}
        >
          <Maximize2 size={14} />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onDownload(attachment)}
          aria-label={label}
          className={control}
        >
          <Download size={14} />
        </button>
      )}

      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="metadata"
        className="hidden"
        aria-hidden
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setDurationMs(seconds * 1_000);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
