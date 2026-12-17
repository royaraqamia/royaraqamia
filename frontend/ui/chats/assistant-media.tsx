'use client';

import { CHAT_MEDIA_ALT } from '@/shared/contracts/chat-media-constants';
import type { ChatMedia } from '@/shared/contracts/chat-media';

/**
 * A picture or clip a member generated through a connected app (ADR-0216).
 *
 * Native browser elements, nothing else: the URL is a same-origin route that
 * mints a fresh signed URL for our own bucket on every read, so there is no
 * vendor token in the page and a thread reopened tomorrow draws the same file.
 * The Android shell is a WebView of this document, so this one renderer is what
 * both clients show and no native port is needed.
 *
 * A surface that holds the thread's viewer hands `onOpen` down; the tap then
 * promotes this file into that same reader, with no second viewer to load
 * (#2227). Without a surface to open into, the inline preview still draws.
 */
export function AssistantMedia({
  media,
  onOpen,
}: {
  media: ChatMedia | null | undefined;
  onOpen?: () => void;
}) {
  if (!media) return null;
  const alt = CHAT_MEDIA_ALT[media.kind];

  const preview = (
    <span className="block">
      {media.kind === 'video' ? (
        <video
          src={media.url}
          preload="metadata"
          playsInline
          aria-label={alt}
          className="max-h-72 w-full rounded-lg border border-border/50"
        />
      ) : (
        <img
          src={media.url}
          alt={alt}
          loading="lazy"
          className="max-h-72 w-auto max-w-full rounded-lg border border-border/50 object-contain"
        />
      )}
    </span>
  );

  if (!onOpen) return <figure className="mt-2">{preview}</figure>;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={alt}
      data-visual="assistant-media"
      className="mt-2 block max-w-full cursor-zoom-in text-start focus-ring"
    >
      {preview}
    </button>
  );
}
