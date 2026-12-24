'use client';

import type { ChatMessageState } from '@/frontend/api/chats/local-store';
import type { ChatAttachment, ChatMessage } from '@/shared/contracts/chat';
import { MessageDeliveryStatus } from './message-delivery-status';

/**
 * A line the composer painted before the thread exists — the assistant draft's
 * first message, or the panel before its hidden thread answers. It stays light:
 * the draft screen loads this row before the message list, so it draws the same
 * bubble shape without pulling in the full message row's viewers.
 */
export function PendingMessageRow({
  message,
  status,
  error,
  onRetry,
  previewUrls,
  onOpenAttachment,
}: {
  message: ChatMessage;
  status: ChatMessageState | undefined;
  error?: string | null;
  onRetry: () => void;
  /** Local object URLs for the files this device staged before sending. */
  previewUrls?: Readonly<Record<string, string>>;
  /** Opens one attachment in the same native/React door as a sent message. */
  onOpenAttachment?: (attachment: ChatAttachment) => void;
}) {
  const failure = error ?? status?.error ?? null;
  const deliveryState: ChatMessageState | undefined =
    status?.status === 'failed'
      ? { status: 'failed', ...(failure ? { error: failure } : {}) }
      : status;

  return (
    <div data-chat-message={message.id} className="flex w-full flex-col items-end gap-1">
      <div className="relative max-w-[85%] rounded-2xl rounded-br-md bg-selected px-3 pe-6 pb-4 pt-2 text-sm leading-relaxed text-selected-foreground shadow-xs">
        {message.attachments.length > 0 ? (
          <ul className="space-y-1">
            {message.attachments.map((attachment) => {
              const preview = previewUrls?.[attachment.id];
              const isImage =
                Boolean(preview) && attachment.mimeType.toLowerCase().startsWith('image/');
              const body = (
                <>
                  {isImage ? (
                    <img
                      src={preview}
                      alt={attachment.fileName}
                      className="size-9 shrink-0 rounded object-cover"
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
                </>
              );
              return (
                <li key={attachment.id}>
                  {onOpenAttachment ? (
                    <button
                      type="button"
                      onClick={() => onOpenAttachment(attachment)}
                      title={attachment.fileName}
                      className="flex w-full items-center gap-1.5 rounded-lg bg-black/10 px-2 py-1 text-start text-xs hover:bg-black/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {body}
                    </button>
                  ) : (
                    <span className="flex items-center gap-1.5 rounded-lg bg-black/10 px-2 py-1 text-xs">
                      {body}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
        {message.location ? (
          <p className="text-xs opacity-80">{message.location.label ?? 'موقع'}</p>
        ) : null}
        {message.body ? (
          <p dir="auto" className="mt-2 whitespace-pre-wrap wrap-anywhere bidi-lines first:mt-0">
            {message.body}
          </p>
        ) : null}
        <MessageDeliveryStatus state={deliveryState} onRetry={onRetry} />
      </div>
    </div>
  );
}
