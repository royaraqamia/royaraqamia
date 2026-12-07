'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState, type ReactNode } from 'react';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_INLINE_COPY } from './file-viewer-inline-copy';
import { viewerItemFromImage, type ViewerImageSource } from './viewer-item';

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
}: {
  items: FileViewerItem[];
  index?: number;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  dataVisual?: string;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const item = items[index];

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

      {openIndex !== null && items.length > 0 && (
        <ViewerOverlay
          items={items}
          index={openIndex}
          onIndexChange={setOpenIndex}
          onClose={() => setOpenIndex(null)}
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
