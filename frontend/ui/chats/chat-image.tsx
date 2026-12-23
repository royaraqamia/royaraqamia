'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getChatAttachmentUrl } from '@/frontend/api/chats';
import { isSessionOwnedMediaUrl } from '@/frontend/api/chats/attachment-media-session';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { AttachmentChip } from './attachment-chip';
import { useCachedAttachmentMediaUrl } from './use-attachment-media';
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
 * the server's otherwise). The media session above the thread can hand back a
 * blob URL synchronously on re-entry; until any URL is known the reserved box
 * shows a neutral placeholder, never the download chip — a chip is a file that
 * could not be drawn, not a picture that is still being read. A device copy
 * paints once its bytes are in hand without a fade or loading pill; a signed
 * copy arriving over the network keeps the quiet arrival transition.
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
  const cachedUrl = useCachedAttachmentMediaUrl(attachment.id);
  const [url, setUrl] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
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
    if (!near || cachedUrl) return;
    let live = true;

    setUnavailable(false);
    void (async () => {
      try {
        const source = resolveUrl
          ? await resolveUrl(attachment)
          : ((await getChatAttachmentUrl(conversationId, attachment.id))?.url ?? null);
        if (!live) return;
        if (source) {
          resolved.current = source;
          // A session-owned blob URL reaches the row through its subscription;
          // keeping it in local state would outlive an eviction and point at a
          // revoked URL.
          setUrl(isSessionOwnedMediaUrl(source) ? null : source);
          setFailed(false);
          setLoaded(false);
        } else {
          setUnavailable(true);
        }
      } catch {
        // The chip below is the answer: a picture that will not load is still
        // a file, and the download path already exists.
        if (live) setUnavailable(true);
      }
    })();

    return () => {
      live = false;
      revokePreviewUrl(resolved.current);
      resolved.current = null;
    };
  }, [attachment, conversationId, resolveUrl, cachedUrl, near, reloadKey]);

  const shownUrl = cachedUrl ?? url;

  // A new source starts invisible only on the network path; a device copy is
  // already the member's own file and is drawn as soon as the element can.
  useEffect(() => {
    setLoaded(false);
  }, [shownUrl]);

  function retryImage() {
    revokePreviewUrl(resolved.current);
    resolved.current = null;
    setFailed(false);
    setUnavailable(false);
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

  if (!shownUrl) {
    if (unavailable) {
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
          <span
            aria-hidden="true"
            data-chat-image-pending={attachment.id}
            className="pointer-events-none absolute inset-0 animate-pulse bg-foreground/10 motion-reduce:animate-none"
          />
          {overlays}
        </span>
      );
    }

    return (
      <span ref={anchor} className={`relative block ${compact ? 'h-full w-full' : ''}`}>
        <span
          aria-hidden="true"
          data-chat-image-pending={attachment.id}
          className={`block animate-pulse rounded-lg bg-foreground/10 motion-reduce:animate-none ${
            compact ? 'h-full w-full' : 'h-24 w-40 max-w-full'
          }`}
        />
        {overlays}
      </span>
    );
  }

  const deviceCopy = shownUrl.startsWith('blob:');
  const visible = loaded || deviceCopy;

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
          src={shownUrl}
          alt={attachment.fileName}
          width={attachment.width ?? undefined}
          height={attachment.height ?? undefined}
          loading="lazy"
          decoding="async"
          data-chat-image={attachment.id}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`${
            deviceCopy ? '' : 'transition-opacity duration-200 motion-reduce:transition-none'
          } ${
            compact
              ? `h-full w-full object-cover ${visible ? 'opacity-100' : 'opacity-0'}`
              : `max-h-64 h-auto w-auto max-w-full object-contain ${
                  visible ? 'opacity-100' : 'opacity-0'
                }`
          }`}
        />
      </button>
      {!visible ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <MediaLoadingPill />
        </span>
      ) : null}
      {overlays}
    </span>
  );
}
