'use client';

import type { ChatMessageState } from '@/frontend/api/chats/local-store';
import type { ChatAttachment, ChatMessage } from '@/shared/contracts/chat';

import { ChatMessageRow } from './chat-message-list';

/**
 * A line the composer painted before the thread has finished loading — the
 * assistant draft's first message, or the panel before its thread exists. It
 * is the same bubble the thread draws, so it does not jump when the stored row
 * replaces it.
 */
export function PendingMessageRow({
  message,
  status,
  error,
  onRetry,
  threadTitle,
  resolveUrl,
  dismissOnNavigate,
}: {
  message: ChatMessage;
  status: ChatMessageState | undefined;
  error?: string | null;
  onRetry: () => void;
  threadTitle: string;
  resolveUrl: (attachment: ChatAttachment) => Promise<string | null>;
  dismissOnNavigate?: () => void;
}) {
  const open = (attachment: ChatAttachment) => {
    void resolveUrl(attachment).then((url) => {
      if (url) window.location.assign(url);
    });
  };
  return (
    <div className="flex w-full flex-col gap-2">
      <ChatMessageRow
        message={message}
        mine
        canDeleteOthers={false}
        threadTitle={threadTitle}
        receipt={null}
        action={null}
        state={status ? { ...status, ...(error ? { error } : {}) } : undefined}
        onRetry={onRetry}
        onResolve={async () => null}
        onEditStart={() => undefined}
        onDownload={open}
        resolveAttachmentUrl={resolveUrl}
        onDelete={() => undefined}
        dismissOnNavigate={dismissOnNavigate}
      />
    </div>
  );
}
