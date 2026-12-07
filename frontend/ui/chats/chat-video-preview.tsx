'use client';

import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { previewTypeLabel } from './chat-preview-type';
import { formatVoiceDuration } from './voice-copy';
import {
  cachedVideoPreview,
  decodeVideoFirstFrame,
  revokePreviewUrl,
  VIDEO_FRAME_TIMEOUT_MS,
  type VideoPreviewData,
} from './video-first-frame';

const FALLBACK: VideoPreviewData = { frame: null, durationMs: 0 };

/**
 * A video in the bubble: its first frame when it can be drawn, and a play badge
 * with its length when it cannot (#2233). The badge is on the first paint; the
 * frame is decoded on a later tick, within a bound, and kept in memory by
 * attachment id. The tap still goes to the one full-screen viewer.
 */
export function ChatVideoPreview({
  conversationId,
  attachment,
  label,
  onDownload,
  onOpen,
  resolveUrl,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
}) {
  const [preview, setPreview] = useState<VideoPreviewData>(
    () => cachedVideoPreview(attachment.id) ?? FALLBACK
  );
  const resolved = useRef<string | null>(null);

  useEffect(() => {
    const cached = cachedVideoPreview(attachment.id);
    if (cached) {
      setPreview(cached);
      return;
    }

    let live = true;
    const controller = new AbortController();
    // A later tick, so scrolling a thread never waits on a media decode.
    const kickoff = window.setTimeout(() => {
      void (async () => {
        try {
          const source = resolveUrl
            ? await resolveUrl(attachment)
            : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null);
          if (!source || !live) return;
          resolved.current = source;
          const data = await decodeVideoFirstFrame(attachment.id, source, {
            signal: controller.signal,
            timeoutMs: VIDEO_FRAME_TIMEOUT_MS,
          });
          if (live) setPreview(data);
        } catch {
          // The badge drawn on the first frame is already the fallback.
        }
      })();
    }, 0);

    return () => {
      live = false;
      window.clearTimeout(kickoff);
      controller.abort();
      revokePreviewUrl(resolved.current);
      resolved.current = null;
    };
  }, [attachment, conversationId, resolveUrl]);

  return (
    <button
      type="button"
      onClick={() => (onOpen ? onOpen(attachment) : onDownload(attachment))}
      aria-label={onOpen ? `${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}` : label}
      className="relative block w-56 max-w-full overflow-hidden rounded-lg bg-background/20"
    >
      {preview.frame ? (
        <img src={preview.frame} alt={attachment.fileName} className="h-28 w-full object-cover" />
      ) : (
        <span className="grid h-28 place-items-center text-[10px] opacity-70">
          {previewTypeLabel(attachment.fileName, 'video')}
        </span>
      )}
      <span className="absolute inset-0 grid place-items-center" aria-hidden>
        <span className="grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white">
          <Play size={16} className="translate-x-0.5" />
        </span>
      </span>
      {preview.durationMs > 0 && (
        <span
          className="font-digits absolute bottom-1 end-1 rounded bg-black/60 px-1 text-[10px] tabular-nums text-white"
          dir="ltr"
        >
          {formatVoiceDuration(preview.durationMs)}
        </span>
      )}
    </button>
  );
}
