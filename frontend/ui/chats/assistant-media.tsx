'use client';

import {
  CHAT_MEDIA_ALT,
  chatMediaFileName,
  chatMediaList,
} from '@/shared/contracts/chat-media-constants';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import { fileViewerKind } from '@/shared/contracts/file-viewer';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { ChatAudioCard } from './chat-audio-card';
import { ChatFormatCard } from './chat-format-card';
import { ChatImage } from './chat-image';
import { ChatVideoPreview } from './chat-video-preview';

function attachmentFor(media: ChatMedia): ChatAttachment {
  return {
    id: `media:${media.url}`,
    fileName: chatMediaFileName(media),
    mimeType: media.mimeType,
    byteSize: media.byteSize ?? 0,
  };
}

/**
 * Generated files from connected tools, drawn with the same inline cards as a
 * member's own attachments (ADR-0216, extended to image/video/audio/file).
 *
 * Up to four files ride one reply as a compact album; every card opens the same
 * thread viewer at its place in the gallery. Audio plays where it sits through
 * the page-level player, and files show their kind, name and size before the
 * tap. No vendor URL or token reaches this component: each descriptor points at
 * our same-origin media route.
 */
export function AssistantMedia({
  media,
  onOpen,
  conversationId,
  messageId,
  threadTitle,
  mine = false,
}: {
  /** A list, or one legacy descriptor from an older cached row. */
  media: ChatMedia | readonly ChatMedia[] | null | undefined;
  onOpen?: (media: ChatMedia) => void;
  /** The thread and line the page-level audio player names the clip by. */
  conversationId?: string;
  messageId?: string;
  threadTitle?: string;
  mine?: boolean;
}) {
  const items = chatMediaList(media);
  if (items.length === 0) return null;

  const visualOnly = items.every((item) => item.kind === 'image' || item.kind === 'video');
  const multiple = items.length > 1;
  const appName = items.find((item) => item.appName)?.appName;

  return (
    <figure className="mt-2 max-w-full" data-visual="assistant-media">
      <div
        className={
          multiple && visualOnly
            ? 'grid w-fit max-w-full grid-cols-2 gap-1.5'
            : 'flex max-w-full flex-col gap-1.5'
        }
      >
        {items.map((item) => {
          const attachment = attachmentFor(item);
          const label = chatMediaFileName(item);
          const alt = CHAT_MEDIA_ALT[item.kind];
          const resolveUrl = async () => item.url;
          const shown = onOpen ? () => onOpen(item) : undefined;

          if (item.kind === 'audio') {
            return (
              <div key={item.url} className="w-full max-w-sm">
                <ChatAudioCard
                  conversationId={conversationId ?? ''}
                  attachment={attachment}
                  messageId={messageId ?? attachment.id}
                  threadTitle={threadTitle ?? ''}
                  mine={mine}
                  resolveUrl={resolveUrl}
                  downloadLabel={label}
                  transcript={item.transcript}
                />
              </div>
            );
          }

          if (item.kind === 'file') {
            return (
              <ChatFormatCard
                key={item.url}
                attachment={attachment}
                kind={fileViewerKind(item.mimeType, label)}
                label={label}
                onDownload={() => shown?.()}
                onOpen={shown}
              />
            );
          }

          if (!shown) {
            return (
              <figure key={item.url} className="max-w-full">
                {item.kind === 'video' ? (
                  <video
                    src={item.url}
                    preload="metadata"
                    playsInline
                    aria-label={alt}
                    className="max-h-72 w-full rounded-lg border border-border/50"
                  />
                ) : (
                  <img
                    src={item.url}
                    alt={alt}
                    loading="lazy"
                    className="max-h-72 w-auto max-w-full rounded-lg border border-border/50 object-contain"
                  />
                )}
              </figure>
            );
          }

          if (item.kind === 'video') {
            return (
              <ChatVideoPreview
                key={item.url}
                conversationId={conversationId ?? ''}
                attachment={attachment}
                label={label}
                onDownload={shown}
                onOpen={shown}
                resolveUrl={resolveUrl}
              />
            );
          }

          return (
            <ChatImage
              key={item.url}
              conversationId={conversationId ?? ''}
              attachment={attachment}
              label={label}
              onDownload={shown}
              onOpen={shown}
              resolveUrl={resolveUrl}
            />
          );
        })}
      </div>
      {appName ? (
        <figcaption className="mt-1 text-[10px] opacity-60">عبر {appName}</figcaption>
      ) : null}
    </figure>
  );
}
