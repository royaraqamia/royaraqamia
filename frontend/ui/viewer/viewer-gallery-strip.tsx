'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { File as FileIcon, FileText, Loader2, Music, Video } from 'lucide-react';

import { fileViewerKind, type FileViewerItem } from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_COPY } from './file-viewer-copy';

const STRIP_ROOT_MARGIN = '160px 0px';

function StripKindIcon({ item }: { item: FileViewerItem }) {
  const kind = fileViewerKind(item.mimeType, item.fileName);
  const Icon =
    kind === 'audio' ? Music : kind === 'video' ? Video : kind === 'file' ? FileIcon : FileText;
  return <Icon size={16} aria-hidden="true" />;
}

function StripThumb({
  item,
  index,
  active,
  resolveItem,
  scrollRoot,
  onSelect,
}: {
  item: FileViewerItem;
  index: number;
  active: boolean;
  resolveItem: (item: FileViewerItem) => Promise<string | null>;
  scrollRoot: RefObject<HTMLDivElement | null>;
  onSelect: (index: number) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const isImage = fileViewerKind(item.mimeType, item.fileName) === 'image';

  useEffect(() => {
    if (!isImage || near) return;
    const node = buttonRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { root: scrollRoot.current, rootMargin: STRIP_ROOT_MARGIN }
    );
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setNear(true);
      return;
    }
    observer.observe(node);
    return () => observer.disconnect();
  }, [isImage, near, scrollRoot]);

  useEffect(() => {
    if (!isImage || !near) return;
    let live = true;
    void resolveItem(item)
      .then((resolved) => {
        if (live && resolved) setUrl(resolved);
      })
      .catch(() => {
        // The active item's own loader reports a failed read; the strip keeps its box.
      });
    return () => {
      live = false;
    };
  }, [isImage, near, item, resolveItem]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(index)}
      aria-label={item.fileName}
      aria-current={active ? 'true' : undefined}
      title={item.fileName}
      className={`relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border-2 bg-muted/30 p-0.5 text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
        active ? 'border-primary text-foreground' : 'border-transparent hover:border-border'
      }`}
    >
      {isImage && url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full rounded-[4px] object-cover"
        />
      ) : isImage && near ? (
        <Loader2 size={12} className="animate-spin" aria-hidden="true" />
      ) : (
        <StripKindIcon item={item} />
      )}
    </button>
  );
}

/**
 * The gallery filmstrip: every item in the current viewer is one tap away and
 * the active one stays in view. Image thumbnails resolve lazily as they scroll
 * into the strip, so opening a gallery never mints URLs for the whole thread.
 */
export function ViewerGalleryStrip({
  items,
  index,
  resolveItem,
  onSelect,
}: {
  items: readonly FileViewerItem[];
  index: number;
  resolveItem: (item: FileViewerItem) => Promise<string | null>;
  onSelect: (index: number) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = stripRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    active?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [index]);

  if (items.length <= 1) return null;

  return (
    <div
      ref={stripRef}
      role="navigation"
      aria-label={FILE_VIEWER_COPY.galleryItems}
      className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-border/60 bg-background/50 px-3 py-1.5"
    >
      {items.map((item, itemIndex) => (
        <StripThumb
          key={`${item.id}-${itemIndex}`}
          item={item}
          index={itemIndex}
          active={itemIndex === index}
          resolveItem={resolveItem}
          scrollRoot={stripRef}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
