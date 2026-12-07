'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import type { ChatPeer } from '@/shared/contracts/chat';
import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_INLINE_COPY } from './file-viewer-inline-copy';
import { viewerItemFromImage, type ViewerImageSource } from './viewer-item';

/**
 * The viewer and the member picker are heavy, so neither is in a surface's
 * first load: both chunks arrive on the tap that actually needs them. The
 * reader itself is the one in `file-viewer.tsx`; this is only its door.
 */
const FileViewer = dynamic(() => import('./file-viewer').then((m) => m.FileViewer), {
  ssr: false,
});
const NewConversationPanel = dynamic(
  () => import('@/frontend/ui/chats/new-conversation-panel').then((m) => m.NewConversationPanel),
  { ssr: false }
);

/**
 * One tap promotes an inline picture to the same full-screen reader a chat
 * attachment uses. Download and forward are the reader's own controls; they
 * live here because the files behind a generated image or a post cover have no
 * chat attachment row to lean on.
 */
export function ViewerLauncher({
  items,
  index = 0,
  children,
  className,
  ariaLabel,
  dataVisual,
}: {
  items: FileViewerItem[];
  index?: number;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  dataVisual?: string;
}) {
  const router = useRouter();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [forwardItem, setForwardItem] = useState<FileViewerItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const item = items[index];

  async function download(target: FileViewerItem) {
    const url = await target.resolveUrl();
    if (url) window.location.assign(url);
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
      setOpenIndex(null);
      router.push(`/chats/${result.conversationId}`);
    } catch {
      setNotice(FILE_VIEWER_INLINE_COPY.forwardFailed);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpenIndex(index)}
        aria-label={ariaLabel ?? `${FILE_VIEWER_INLINE_COPY.open} ${item?.fileName ?? ''}`.trim()}
        data-visual={dataVisual}
        className={className}
      >
        {children}
      </button>

      {notice ? (
        <p role="alert" className="text-xs font-medium text-foreground">
          {notice}
        </p>
      ) : null}

      {openIndex !== null && items.length > 0 && (
        <FileViewer
          open
          onOpenChange={(next) => {
            if (!next) setOpenIndex(null);
          }}
          items={items}
          index={openIndex}
          onIndexChange={setOpenIndex}
          onDownload={(target) => void download(target)}
          onForward={setForwardItem}
        />
      )}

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

/**
 * A post's cover and its in-text images are described by plain, serialisable
 * data, so a server component can hand them to this client door. The gallery
 * is the post's own list, never the feed's.
 */
export function ViewerImageLink({
  sources,
  index = 0,
  children,
  className,
  ariaLabel,
  dataVisual,
}: {
  sources: ViewerImageSource[];
  index?: number;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  dataVisual?: string;
}) {
  const items = useMemo(() => sources.map(viewerItemFromImage), [sources]);
  return (
    <ViewerLauncher
      items={items}
      index={index}
      className={className}
      ariaLabel={ariaLabel}
      dataVisual={dataVisual}
    >
      {children}
    </ViewerLauncher>
  );
}
