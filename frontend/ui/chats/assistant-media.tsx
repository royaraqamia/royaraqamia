'use client';

import { useEffect, useState, type ReactNode } from 'react';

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
import {
  ChatInlineMenu,
  MediaImageFallback,
  MediaTransferOverlay,
  type InlineTransferState,
} from './chat-inline-actions';
import { ChatVideoPreview } from './chat-video-preview';

function attachmentFor(media: ChatMedia): ChatAttachment {
  return {
    id: `media:${media.url}`,
    fileName: chatMediaFileName(media),
    mimeType: media.mimeType,
    byteSize: media.byteSize ?? 0,
  };
}

/** Generated picture drawn without a viewer door (tests, bare surfaces). */
function BareGeneratedImage({
  media,
  alt,
  resolveMedia,
}: {
  media: ChatMedia;
  alt: string;
  resolveMedia?: (media: ChatMedia) => Promise<string | null>;
}) {
  const [src, setSrc] = useState(media.url);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!resolveMedia) return;
    let live = true;
    void resolveMedia(media)
      .then((url) => {
        if (live && url) {
          setSrc(url);
          setFailed(false);
        }
      })
      .catch(() => {
        // The URL fallback below still lets the browser try the route.
      });
    return () => {
      live = false;
    };
  }, [media, resolveMedia, reloadKey]);

  if (failed) {
    return (
      <MediaImageFallback
        onRetry={() => {
          setFailed(false);
          setReloadKey((value) => value + 1);
        }}
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="max-h-72 w-auto max-w-full rounded-lg border border-border/50 object-contain"
    />
  );
}

/**
 * Generated files from connected tools, drawn with the same inline cards as a
 * member's own attachments (ADR-0216, extended to image/video/audio/file).
 *
 * Up to four files ride one reply as a compact gallery; every card opens the
 * same thread viewer at its place in the gallery and carries the same forward /
 * save / jump menu and transfer status as an uploaded attachment. No vendor URL
 * or token reaches this component: each descriptor points at our same-origin
 * media route and its bytes come through the private device media cache once
 * viewed.
 */
export function AssistantMedia({
  media,
  onOpen,
  conversationId,
  messageId,
  threadTitle,
  mine = false,
  resolveMedia,
  onDownloadMedia,
  onForward,
  onJump,
  transferState,
  onRetryTransfer,
}: {
  /** A list, or one legacy descriptor from an older cached row. */
  media: ChatMedia | readonly ChatMedia[] | null | undefined;
  onOpen?: (media: ChatMedia) => void;
  /** The thread and line the page-level audio player names the clip by. */
  conversationId?: string;
  messageId?: string;
  threadTitle?: string;
  mine?: boolean;
  /** The private media store first, then the same-origin route. */
  resolveMedia?: (media: ChatMedia) => Promise<string | null>;
  onDownloadMedia?: (media: ChatMedia) => void;
  onForward?: (media: ChatMedia) => void;
  onJump?: () => void;
  transferState?: InlineTransferState;
  onRetryTransfer?: () => void;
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
          const resolveUrl = async () => (resolveMedia ? await resolveMedia(item) : item.url);
          const shown = onOpen ? () => onOpen(item) : undefined;
          const overlayTone =
            item.kind === 'image' || item.kind === 'video' ? 'overlay' : 'default';
          const menu: ReactNode = (
            <ChatInlineMenu
              tone={overlayTone}
              label={label}
              onSave={onDownloadMedia ? () => onDownloadMedia(item) : undefined}
              onForward={onForward ? () => onForward(item) : undefined}
              onJump={onJump}
            />
          );

          if (item.kind === 'audio') {
            return (
              <div key={item.url} className="relative w-full max-w-sm">
                <ChatAudioCard
                  conversationId={conversationId ?? ''}
                  attachment={attachment}
                  messageId={messageId ?? attachment.id}
                  threadTitle={threadTitle ?? ''}
                  mine={mine}
                  resolveUrl={resolveUrl}
                  onDownload={onDownloadMedia ? () => onDownloadMedia(item) : undefined}
                  onOpen={onOpen ? () => onOpen(item) : undefined}
                  onForward={onForward ? () => onForward(item) : undefined}
                  onJump={onJump}
                  transcript={item.transcript}
                  transferState={transferState}
                  onRetryTransfer={onRetryTransfer}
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
                onDownload={() => {
                  if (onDownloadMedia) onDownloadMedia(item);
                  else shown?.();
                }}
                onOpen={shown}
                menu={menu}
                transferState={transferState}
                onRetryTransfer={onRetryTransfer}
              />
            );
          }

          if (!shown) {
            return (
              <figure key={item.url} className="relative max-w-full">
                {item.kind === 'video' ? (
                  <video
                    src={item.url}
                    preload="metadata"
                    playsInline
                    aria-label={alt}
                    className="max-h-72 w-full rounded-lg border border-border/50"
                  />
                ) : (
                  <BareGeneratedImage media={item} alt={alt} resolveMedia={resolveMedia} />
                )}
                {transferState ? (
                  <span className="absolute start-1.5 top-1.5 z-10">
                    <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
                  </span>
                ) : null}
                {menu ? <span className="absolute end-1.5 top-1.5 z-10">{menu}</span> : null}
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
                menu={menu}
                transferState={transferState}
                onRetryTransfer={onRetryTransfer}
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
              menu={menu}
              transferState={transferState}
              onRetryTransfer={onRetryTransfer}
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
