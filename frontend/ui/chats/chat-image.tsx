'use client';

import { useEffect, useRef, useState } from 'react';
import { getChatAttachmentUrl } from '@/frontend/api/chats';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import { AttachmentChip } from './attachment-chip';
import { revokePreviewUrl } from './video-first-frame';

/**
 * A picture, drawn where it sits (ADR-0139).
 *
 * The member attached it to ask about it, so the thread shows the picture the
 * assistant read rather than a file name they have to open to recognise. The
 * bytes are asked for on mount, through the same reader a chip downloads with
 * (#1033: the device's copy when it has one, the server's otherwise), and the
 * chip stands in until they arrive — and stays if they never do, so an image
 * that cannot be read is still a file the member can open.
 *
 * A picture is drawn on the screen only: the assistant's history stays text,
 * so an old image is not sent to the model again on every later question.
 */
/**
 * How far past the viewport a picture starts reading (#2302): one flick away, so
 * its bytes are already here when the row arrives, and nothing is asked for a
 * picture the reader may never scroll to.
 */
const CHAT_IMAGE_ROOT_MARGIN = '200px 0px';

export function ChatImage({
  conversationId,
  attachment,
  label,
  onDownload,
  onOpen,
  resolveUrl,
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
}) {
  const [url, setUrl] = useState<string | null>(null);
  const resolved = useRef<string | null>(null);
  /** The element the thread watches to decide whether this picture is worth reading. */
  const anchor = useRef<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(false);

  /**
   * The bytes are asked for when the picture is nearly on screen, not when the
   * row mounts (#2302): a 200-line thread holds every row, and only the ones the
   * reader can scroll to should cost a request and a download. An engine without
   * `IntersectionObserver` reads at once, which is the behaviour this replaced.
   */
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

    // An element with no layout at all — a renderer that lays nothing out, a
    // panel closed with `display: none` — cannot be judged off screen, and an
    // observer would never call back for it. Reading is the safe answer.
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
  }, [attachment, conversationId, resolveUrl, near]);

  if (!url) {
    return (
      <span ref={anchor} className="block">
        <AttachmentChip
          attachment={attachment}
          label={label}
          onDownload={onDownload}
          onOpen={onOpen}
        />
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => (onOpen ? onOpen(attachment) : onDownload(attachment))}
      className="block overflow-hidden rounded-lg bg-background/20"
      aria-label={onOpen ? `${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}` : label}
    >
      {/* A plain `<img>`: the URL is a short-lived signed one, or a blob the
          device already holds, so there is nothing for an optimiser to fetch
          ahead of time and a second copy would mean a second expiry. */}
      <img
        src={url}
        alt={attachment.fileName}
        loading="lazy"
        decoding="async"
        className="max-h-64 w-auto max-w-full object-contain"
      />
    </button>
  );
}
