'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import type { ChatPeer } from '@/shared/contracts/chat';
import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_INLINE_COPY } from './file-viewer-inline-copy';
import { saveDownload } from '@/frontend/shared/download';

/**
 * The reader's controls for a file that has no chat attachment row: a
 * generated picture or a Community post picture. Loaded only after the first
 * tap (see `viewer-launcher.tsx`), so neither the reader nor the member picker
 * costs a route that never opens a picture.
 */
const FileViewer = dynamic(() => import('./file-viewer').then((m) => m.FileViewer), {
  ssr: false,
});
const NewConversationPanel = dynamic(
  () => import('@/frontend/ui/chats/new-conversation-panel').then((m) => m.NewConversationPanel),
  { ssr: false }
);

export function ViewerOverlay({
  items,
  index,
  onIndexChange,
  onClose,
  onDownload,
}: {
  items: FileViewerItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Surfaces whose files are generated in memory save them under their own name. */
  onDownload?: (item: FileViewerItem) => void | Promise<void>;
}) {
  const router = useRouter();
  const [forwardItem, setForwardItem] = useState<FileViewerItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function download(item: FileViewerItem) {
    const url =
      (item.resolveDownloadUrl && (await item.resolveDownloadUrl())) ?? (await item.resolveUrl());
    if (!url) throw new Error('download unavailable');
    await saveDownload({ url, fileName: item.fileName, mimeType: item.mimeType });
  }

  async function forwardTo(peer: ChatPeer) {
    if (!forwardItem) return;
    try {
      const { forwardChatAttachment } =
        await import('@/frontend/state/chats/forward-chat-attachment');
      const result = await forwardChatAttachment(forwardItem, peer.id);
      if (!result.ok) throw new Error('forward failed');
      setNotice(FILE_VIEWER_INLINE_COPY.forwarded);
      setForwardItem(null);
      onClose();
      router.push(`/chats/${result.conversationId}`);
    } catch {
      setNotice(FILE_VIEWER_INLINE_COPY.forwardFailed);
    }
  }

  return (
    <>
      {notice ? (
        <p role="alert" className="text-xs font-medium text-foreground">
          {notice}
        </p>
      ) : null}

      <FileViewer
        open
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        items={items}
        index={index}
        onIndexChange={onIndexChange}
        onDownload={(item) => {
          if (onDownload) return onDownload(item);
          return download(item);
        }}
        onForward={setForwardItem}
      />

      {forwardItem !== null && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) setForwardItem(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogTitle>{FILE_VIEWER_INLINE_COPY.forward}</DialogTitle>
            <DialogDescription className="sr-only">
              {FILE_VIEWER_INLINE_COPY.chooseChat}
            </DialogDescription>
            <NewConversationPanel
              onPick={(peer) => void forwardTo(peer)}
              onClose={() => setForwardItem(null)}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
