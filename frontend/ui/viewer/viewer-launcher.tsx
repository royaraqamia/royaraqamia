'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import {
  nativeFileViewerDoorsEnabled,
  openInNativeFileViewer,
} from '@/frontend/shared/file-viewer/native-viewer';
import { FILE_VIEWER_INLINE_COPY } from './file-viewer-inline-copy';
import { viewerItemFromImage, viewerItemFromText, type ViewerImageSource } from './viewer-item';

/**
 * The overlay owns the reader, the member picker and their copy. It is fetched
 * on the tap that opens a picture, never on a route's first frame: the viewer
 * chunk (PDF.js, Highlight.js, gestures) stays out of a post that is only read.
 */
const ViewerOverlay = dynamic(() => import('./viewer-overlay').then((m) => m.ViewerOverlay), {
  ssr: false,
});

/**
 * One tap promotes an inline picture to the same full-screen reader a chat
 * attachment uses. This is only the door: the toolbar and the forward dialog
 * live in the overlay above, which the tap brings in.
 */
export function ViewerLauncher({
  items,
  index = 0,
  children,
  className,
  ariaLabel,
  dataVisual,
  onClose,
}: {
  items: FileViewerItem[];
  index?: number;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  dataVisual?: string;
  /** Called when the reader closes, so a local item can return its object URL. */
  onClose?: () => void;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const item = items[index];

  function openAt(at: number) {
    const chosen = items[at];
    if (!chosen || !nativeFileViewerDoorsEnabled()) {
      setOpenIndex(at);
      return;
    }
    void openInNativeFileViewer(chosen).then((opened) => {
      if (!opened) setOpenIndex(at);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => openAt(index)}
        aria-label={ariaLabel ?? `${FILE_VIEWER_INLINE_COPY.open} ${item?.fileName ?? ''}`.trim()}
        data-visual={dataVisual}
        className={className}
      >
        {children}
      </button>

      {openIndex !== null && items.length > 0 && (
        <ViewerOverlay
          items={items}
          index={openIndex}
          onIndexChange={setOpenIndex}
          onClose={() => {
            setOpenIndex(null);
            onClose?.();
          }}
        />
      )}
    </>
  );
}

/**
 * A post's cover and its in-text pictures are described by plain, serialisable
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

/**
 * Text the page already holds becomes a reader door. The object URL belongs to
 * this door: it is returned when the reader closes or the surface unmounts, and
 * a diff too large for the reader keeps the surface's own in-page rendering.
 */
export function ViewerTextLink({
  text,
  fileName,
  mimeType,
  children,
  className,
  ariaLabel,
  dataVisual,
}: {
  text: string;
  fileName: string;
  mimeType: string;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  dataVisual?: string;
}) {
  const { item, release } = useMemo(
    () => viewerItemFromText(text, fileName, mimeType),
    [text, fileName, mimeType]
  );
  useEffect(() => () => release(), [release]);

  return (
    <ViewerLauncher
      items={[item]}
      onClose={release}
      className={className}
      ariaLabel={ariaLabel ?? `${FILE_VIEWER_INLINE_COPY.open} ${fileName}`}
      dataVisual={dataVisual}
    >
      {children}
    </ViewerLauncher>
  );
}
