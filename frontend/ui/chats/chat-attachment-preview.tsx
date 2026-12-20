'use client';

import { chatAttachmentIsVoiceNote } from '@/shared/contracts/chat-constants';
import type { ChatAttachment } from '@/shared/contracts/chat';
import { fileViewerKind } from '@/shared/contracts/file-viewer';
import { ChatAudioCard } from './chat-audio-card';
import { ChatFormatCard } from './chat-format-card';
import { ChatImage } from './chat-image';
import { ChatVideoPreview } from './chat-video-preview';
import { VoiceNotePlayer } from './voice-note-player';

/**
 * One bubble preview per kind of file (#2233). The decision is the viewer's
 * exact allowlist, so a SVG, an HTML file or an undecodeable format can never
 * take the image path just because its name ends in `.png` (issue #1852).
 * Pictures and voice notes keep their existing players; the rest gain cards
 * that all open the same full-screen reader.
 */
export function ChatAttachmentPreview({
  conversationId,
  attachment,
  messageId,
  threadTitle,
  mine,
  label,
  onDownload,
  onOpen,
  resolveUrl,
  transcript,
}: {
  conversationId: string;
  attachment: ChatAttachment;
  /** The line this file sits in; the floating player navigates back to it. */
  messageId: string;
  /** The conversation's name; the floating player names the clip with it. */
  threadTitle: string;
  mine: boolean;
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  resolveUrl?: (attachment: ChatAttachment) => Promise<string | null>;
  /** The words of a voice note, when the message carries its transcript. */
  transcript?: string | null;
}) {
  const kind = fileViewerKind(attachment.mimeType, attachment.fileName);

  if (kind === 'image') {
    return (
      <ChatImage
        conversationId={conversationId}
        attachment={attachment}
        label={label}
        onDownload={onDownload}
        onOpen={onOpen}
        resolveUrl={resolveUrl}
      />
    );
  }

  if (kind === 'audio') {
    const download = () => onDownload(attachment);
    return chatAttachmentIsVoiceNote(attachment.mimeType) ? (
      <VoiceNotePlayer
        conversationId={conversationId}
        attachment={attachment}
        messageId={messageId}
        threadTitle={threadTitle}
        mine={mine}
        resolveUrl={resolveUrl}
        onDownload={download}
        downloadLabel={label}
        transcript={transcript}
      />
    ) : (
      <ChatAudioCard
        conversationId={conversationId}
        attachment={attachment}
        messageId={messageId}
        threadTitle={threadTitle}
        mine={mine}
        resolveUrl={resolveUrl}
        onDownload={download}
        downloadLabel={label}
        transcript={transcript}
      />
    );
  }

  if (kind === 'video') {
    return (
      <ChatVideoPreview
        conversationId={conversationId}
        attachment={attachment}
        label={label}
        onDownload={onDownload}
        onOpen={onOpen}
        resolveUrl={resolveUrl}
      />
    );
  }

  return (
    <ChatFormatCard
      attachment={attachment}
      kind={kind}
      label={label}
      onDownload={onDownload}
      onOpen={onOpen}
    />
  );
}
