'use client';

import { lazy, Suspense, useRef } from 'react';
import { Mic, Paperclip, Play, X } from 'lucide-react';

import { fileViewerKind } from '@/shared/contracts/file-viewer';
import { CHAT_COMPOSE_ATTACHMENTS_COPY } from './chat-compose-attachments-copy';

/**
 * Previews and the viewer are a second boundary: the assistant panel warms
 * this control up on other routes, and a draft with no files must not pay for
 * waveforms, the viewer loader or the object-URL lifetime code.
 */
const StagedAttachmentList = lazy(() =>
  import('./chat-staged-previews').then((module) => ({ default: module.StagedAttachmentList }))
);

/**
 * The composer's attachment control (ADR-0127, #933).
 *
 * Two pieces that belong to one thing: the staged files above the field, and the
 * paperclip inside it. They live together because they share the words — the
 * paperclip's name and a tile's removal label come from
 * `shared/copy/chat-compose-attachments.json`, the same source that generates
 * the app's `ChatComposeAttachmentsCopy`, so the app's control cannot be worded
 * differently from the site's.
 */
export function ChatStagedFiles({
  files,
  onRemoveFile,
}: {
  files: File[];
  onRemoveFile: (index: number) => void;
}) {
  if (files.length === 0) return null;

  return (
    <Suspense fallback={null}>
      <StagedAttachmentList
        files={files}
        onRemoveFile={onRemoveFile}
        icon={(file) => {
          const kind = fileViewerKind(file.type, file.name);
          if (kind === 'audio') return <Mic size={13} aria-hidden />;
          if (kind === 'video') return <Play size={12} aria-hidden fill="currentColor" />;
          return <Paperclip size={18} aria-hidden />;
        }}
        removeIcon={<X size={11} />}
        removeLabel={(name) => CHAT_COMPOSE_ATTACHMENTS_COPY.removeFile.replace('{name}', name)}
      />
    </Suspense>
  );
}

/**
 * The paperclip and the picker it opens. It is placed inside the field by its
 * caller, which is why the position is a class rather than this component's
 * layout.
 */
export function ChatAttachButton({
  onAddFiles,
  disabled,
  className,
}: {
  onAddFiles: (files: File[]) => void;
  disabled: boolean;
  className?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          onAddFiles(Array.from(event.target.files ?? []));
          // Reset so picking the same file twice still fires a change.
          event.target.value = '';
        }}
      />
      <button
        type="button"
        aria-label={CHAT_COMPOSE_ATTACHMENTS_COPY.attach}
        disabled={disabled}
        onClick={() => fileInputRef.current?.click()}
        className={className}
      >
        <Paperclip size={16} />
      </button>
    </>
  );
}
