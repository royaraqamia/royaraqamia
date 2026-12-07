'use client';

import { CHAT_MEDIA_ALT, type ChatMedia } from '@/shared/contracts/chat-media';
import { viewerItemFromChatMedia } from '@/frontend/ui/viewer/viewer-item';
import { ViewerLauncher } from '@/frontend/ui/viewer/viewer-launcher';

/**
 * A picture or clip a member generated through a connected app (ADR-0216).
 *
 * Native browser elements, nothing else: the URL is a same-origin route that
 * mints a fresh signed URL for our own bucket on every read, so there is no
 * vendor token in the page and a thread reopened tomorrow draws the same file.
 * The Android shell is a WebView of this document, so this one renderer is what
 * both clients show and no native port is needed.
 *
 * The tap promotes the file to the same reader a chat attachment uses; a
 * gallery of every generated picture in the thread is carried with it so a
 * swipe walks the answer, not the feed (issue #2227).
 */
export function AssistantMedia({
  media,
  gallery,
}: {
  media: ChatMedia | null | undefined;
  gallery?: ChatMedia[];
}) {
  if (!media) return null;
  const alt = CHAT_MEDIA_ALT[media.kind];
  const all = gallery && gallery.length > 0 ? gallery : [media];
  const items = all.map(viewerItemFromChatMedia);
  const at = Math.max(
    0,
    items.findIndex((item) => item.id === `media:${media.url}`)
  );

  return (
    <ViewerLauncher
      items={items}
      index={at}
      ariaLabel={`${alt} — ${items[at]?.fileName ?? ''}`}
      dataVisual="assistant-media"
      className="mt-2 block max-w-full cursor-zoom-in text-start focus-ring"
    >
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
    </ViewerLauncher>
  );
}
