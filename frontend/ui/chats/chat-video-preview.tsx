'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';

import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import type { ChatAttachment } from '@/shared/contracts/chat';
import {
  CHAT_INLINE_COPY,
  MediaImageFallback,
  MediaTransferOverlay,
  type InlineTransferState,
} from './chat-inline-actions';
import { useCachedAttachmentUrl } from '@/frontend/state/chats/use-attachment-media-url';
import { previewTypeLabel } from './chat-preview-type';
import { formatVoiceDuration } from './voice-copy';
import {
  cachedVideoPreview,
  decodeVideoFirstFrame,
  VIDEO_FRAME_TIMEOUT_MS,
  type VideoPreviewData,
} from './video-first-frame';

const FALLBACK: VideoPreviewData = { frame: null, durationMs: 0 };

/**
 * A video in the bubble: its first frame when it can be drawn, and a play badge
 * with its length when it cannot (#2233). The frame is decoded on a later tick,
 * kept in memory by attachment id, and a resolve failure gets the shared
 * retry face. The tap still goes to the one full-screen viewer.
 */
export function ChatVideoPreview({
  conversationId,
  attachment,
  label,
  onDownload,
  onOpen,
  resolveUrl,
  menu,
  transferState,
  onRetryTransfer,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
  menu?: ReactNode;
  transferState?: InlineTransferState;
  onRetryTransfer?: () => void;
}) {
  const cachedUrl = useCachedAttachmentUrl(attachment.id);
  const [preview, setPreview] = useState<VideoPreviewData>(
    () => cachedVideoPreview(attachment.id) ?? FALLBACK
  );
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const cached = cachedVideoPreview(attachment.id);
    if (cached) {
      setPreview(cached);
      return;
    }

    let live = true;
    const controller = new AbortController();
    setFailed(false);
    // A later tick, so scrolling a thread never waits on a media decode.
    const kickoff = window.setTimeout(() => {
      void (async () => {
        try {
          const source =
            cachedUrl ??
            (resolveUrl
              ? await resolveUrl(attachment)
              : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null));
          if (!live) return;
          if (!source) {
            setFailed(true);
            return;
          }
          const data = await decodeVideoFirstFrame(attachment.id, source, {
            signal: controller.signal,
            timeoutMs: VIDEO_FRAME_TIMEOUT_MS,
          });
          if (!live) return;
          setPreview(data);
        } catch {
          if (live) setFailed(true);
        }
      })();
    }, 0);

    return () => {
      live = false;
      window.clearTimeout(kickoff);
      controller.abort();
    };
  }, [attachment, conversationId, resolveUrl, reloadKey, cachedUrl]);

  function retry() {
    setReloadKey((value) => value + 1);
  }

  const overlays = (
    <>
      {menu ? <span className="absolute end-1.5 top-1.5 z-10">{menu}</span> : null}
      {transferState ? (
        <span className="absolute start-1.5 top-1.5 z-10">
          <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
        </span>
      ) : null}
    </>
  );

  if (failed) {
    return (
      <div className="relative max-w-full">
        <MediaImageFallback onRetry={retry} label={CHAT_INLINE_COPY.videoFailed} className="w-56" />
        {overlays}
      </div>
    );
  }

  return (
    <div className="relative w-56 max-w-full">
      <button
        type="button"
        onClick={() => (onOpen ? onOpen(attachment) : onDownload(attachment))}
        aria-label={onOpen ? `${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}` : label}
        className="relative block w-full overflow-hidden rounded-lg bg-background/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {preview.frame ? (
          <img
            src={preview.frame}
            alt={attachment.fileName}
            onError={retry}
            className="h-28 w-full object-cover"
          />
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
      {overlays}
    </div>
  );
}
