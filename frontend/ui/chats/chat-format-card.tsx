'use client';

import type { ReactNode } from 'react';
import { Download, File, FileArchive, FileCode2, FileText } from 'lucide-react';

import { formatAttachmentSize } from '@/frontend/shared/format-bytes';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import type { ChatAttachment } from '@/shared/contracts/chat';
import type { FileViewerKind } from '@/shared/contracts/file-viewer';
import { MediaTransferOverlay, type InlineTransferState } from './chat-inline-actions';
import { previewIsArchive, previewTypeLabel } from './chat-preview-type';

/**
 * A PDF, document, code file or archive in the bubble (#2233): the format, its
 * name and its size, in one tap target that opens the same in-app viewer. This
 * is only a card — PDF.js and the Office extractor stay in the viewer's lazy
 * chunk, so a thread that never opens a file never loads them.
 */
export function ChatFormatCard({
  attachment,
  kind,
  label,
  onDownload,
  onOpen,
  menu,
  transferState,
  onRetryTransfer,
}: {
  attachment: ChatAttachment;
  kind: FileViewerKind;
  label: string;
  onDownload: (attachment: ChatAttachment) => void;
  onOpen?: (attachment: ChatAttachment) => void;
  menu?: ReactNode;
  transferState?: InlineTransferState;
  onRetryTransfer?: () => void;
}) {
  const Icon =
    kind === 'pdf' || kind === 'document'
      ? FileText
      : kind === 'code'
        ? FileCode2
        : previewIsArchive(attachment.fileName)
          ? FileArchive
          : File;

  return (
    <div className="relative w-full">
      <button
        type="button"
        onClick={() => (onOpen ? onOpen(attachment) : onDownload(attachment))}
        aria-label={onOpen ? `${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}` : label}
        className="flex w-full items-center gap-2 rounded-lg bg-background/20 p-2 pe-9 text-right hover:bg-background/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-foreground/10">
          <Icon size={16} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-digits text-[10px] font-bold tracking-wide opacity-70" dir="ltr">
            {previewTypeLabel(attachment.fileName, kind)}
          </span>
          <span className="truncate text-[11px]">{attachment.fileName}</span>
        </span>
        {attachment.byteSize > 0 ? (
          <span className="font-digits shrink-0 text-[10px] tabular-nums opacity-70" dir="ltr">
            {formatAttachmentSize(attachment.byteSize)}
          </span>
        ) : null}
        {!onOpen && <Download size={12} className="shrink-0 opacity-70" aria-hidden />}
      </button>
      {menu ? <span className="absolute end-1 top-1 z-10">{menu}</span> : null}
      {transferState ? (
        <span className="absolute -bottom-1 start-2 z-10">
          <MediaTransferOverlay state={transferState} onRetry={onRetryTransfer} />
        </span>
      ) : null}
    </div>
  );
}
