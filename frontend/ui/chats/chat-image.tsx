'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getChatAttachmentUrl } from '@/frontend/api/chats';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { AttachmentChip } from './attachment-chip';
import {
  MediaImageFallback,
  MediaLoadingPill,
  MediaTransferOverlay,
  type InlineTransferState,
} from './chat-inline-actions';
import { revokePreviewUrl } from './video-first-frame';

/**
 * A picture, drawn where it sits (ADR-0139).
 *
 * The bytes are asked for when the picture is nearly on screen, through the
 * same reader a chip downloads with (#1033: the device's copy when it has one,
 * the server's otherwise). While they resolve the chip stands in; while the
 * decoded image is arriving a loading pill is visible, and a picture that
 * cannot load gets the shared failed-image fallback with its own retry.
 */
const CHAT_IMAGE_ROOT_MARGIN = '200px 0px';

/**
 * The space a picture will fill, painted as a transparent picture of the same
 * box (#2326).
 */
function reservedBox(width: number, height: number): string {
  return (
    'data:image/svg+xml,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"></svg>`
    )
  );
}

export function ChatImage({
  conversationId,
  attachment,
  label,
  onDownload,
  onOpen,
  resolveUrl,
  menu,
  transferState,
  onRetryTransfer,
  compact = false,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  /** The thread's download sentence, with this file's name already in it. */
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  /** The shared viewer, when the surface has one; a tap opens there. */
  onOpen?: (attachment: ChatAttachment) => void;
  /** Where this picture's bytes come from: the device's copy, else the server's. */
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
  /** The shared inline action menu, supplied by the row. */
  menu?: ReactNode;
  transferState?: InlineTransferState;
  onRetryTransfer?: () => void;
  /** A square collage tile instead of the natural-ratio bubble image. */
  compact?: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const resolved = useRef<string | null>(null);
  /** The element the thread watches to decide whether this picture is worth reading. */
  const anchor = useRef<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (near) return;
    const node = anchor.current;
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
      { rootMargin: CHAT_IMAGE_ROOT_MARGIN }
    );

    const box = node.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) {
      setNear(true);
      return;
    }

    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let live = true;

    void (async () => {
      try {
        const source = resolveUrl
          ? await resolveUrl(attachment)
          : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null);
        if (live && source) {
          resolved.current = source;
          setUrl(source);
          setFailed(false);
          setLoaded(false);
        }
      } catch {
        // The chip below is the answer: a picture that will not load is still
        // a file, and the download path already exists.
      }
    })();

    return () => {
      live = false;
      revokePreviewUrl(resolved.current);
      resolved.current = null;
    };
  }, [attachment, conversationId, resolveUrl, near, reloadKey]);

  function retryImage() {
    revokePreviewUrl(resolved.current);
    resolved.current = null;
    setFailed(false);
    setLoaded(false);
    setUrl(null);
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
      <span ref={anchor} className={`relative block ${compact ? 'h-full w-full' : 'max-w-full'}`}>
        <MediaImageFallback onRetry={retryImage} className="min-w-44" />
        {overlays}
      </span>
    );
  }

  if (!url) {
    if (attachment.width && attachment.height) {
      return (
        <span
          ref={anchor}
          className={`relative block overflow-hidden rounded-lg bg-background/20 ${
            compact ? 'h-full w-full' : ''
          }`}
        >
          <img
            src={reservedBox(attachment.width, attachment.height)}
            width={attachment.width}
            height={attachment.height}
            alt=""
            aria-hidden="true"
            data-chat-image={attachment.id}
            className={
              compact
                ? 'h-full w-full object-cover opacity-0'
                : 'max-h-64 h-auto w-auto max-w-full object-contain'
            }
          />
          <span className="absolute inset-0 flex items-center justify-center p-1">
            <AttachmentChip
              attachment={attachment}
              label={label}
              onDownload={onDownload}
              onOpen={onOpen}
            />
          </span>
          {overlays}
        </span>
      );
    }
    return (
      <span ref={anchor} className={`relative block ${compact ? 'h-full w-full' : ''}`}>
        <AttachmentChip
          attachment={attachment}
          label={label}
          onDownload={onDownload}
          onOpen={onOpen}
        />
        {overlays}
      </span>
    );
  }

  return (
    <span className={`relative block ${compact ? 'h-full w-full' : 'max-w-full'}`}>
      <button
        type="button"
        onClick={() => (onOpen ? onOpen(attachment) : onDownload(attachment))}
        className={`block overflow-hidden rounded-lg bg-background/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
          compact ? 'h-full w-full overflow-hidden rounded-lg' : ''
        }`}
        aria-label={onOpen ? `${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}` : label}
      >
        {/* A plain `<img>`: the URL is a short-lived signed one, or a blob the
            device already holds, so there is nothing for an optimiser to fetch
            ahead of time and a second copy would mean a second expiry. */}
        <img
          src={url}
          alt={attachment.fileName}
          width={attachment.width ?? undefined}
          height={attachment.height ?? undefined}
          loading="lazy"
          decoding="async"
          data-chat-image={attachment.id}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`transition-opacity duration-200 motion-reduce:transition-none ${
            compact
              ? `h-full w-full object-cover ${loaded ? 'opacity-100' : 'opacity-0'}`
              : `max-h-64 h-auto w-auto max-w-full object-contain ${
                  loaded ? 'opacity-100' : 'opacity-0'
                }`
          }`}
        />
      </button>
      {!loaded ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <MediaLoadingPill />
        </span>
      ) : null}
      {overlays}
    </span>
  );
}
