'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import type { PDFPageProxy } from 'pdfjs-dist';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';
import { pdfViewportRotation } from './pdf-layout';

const THUMBNAIL_WIDTH = 72;
const THUMBNAIL_ROOT_MARGIN = '240px 0px';

/**
 * One page thumbnail, drawn lazily when it scrolls near the rail's viewport.
 * Rebuilding on rotation keeps the miniature in the same orientation as the
 * page it jumps to.
 */
function PdfThumbnail({
  pageNumber,
  getPage,
  rotation,
  active,
  scrollRoot,
  onSelect,
}: {
  pageNumber: number;
  getPage: (pageNumber: number) => Promise<PDFPageProxy>;
  rotation: number;
  active: boolean;
  scrollRoot: RefObject<HTMLDivElement | null>;
  onSelect: (pageNumber: number) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'ready' | 'failed'>('idle');

  useEffect(() => {
    if (near) return;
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
      { root: scrollRoot.current, rootMargin: THUMBNAIL_ROOT_MARGIN }
    );
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setNear(true);
      return;
    }
    observer.observe(node);
    return () => observer.disconnect();
  }, [near, scrollRoot]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;
    setStatus('rendering');

    void (async () => {
      try {
        const page = await getPage(pageNumber);
        if (cancelled) return;
        const effectiveRotation = pdfViewportRotation(page.rotate ?? 0, rotation);
        const natural = page.getViewport({ scale: 1, rotation: effectiveRotation });
        const scale = THUMBNAIL_WIDTH / Math.max(1, natural.width);
        const viewport = page.getViewport({ scale, rotation: effectiveRotation });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        const task = page.render({
          canvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });
        renderTask = task;
        await task.promise;
        if (cancelled) return;
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('failed');
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // A finished thumbnail render has nothing left to cancel.
      }
    };
  }, [near, pageNumber, getPage, rotation]);

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-label={`${FILE_VIEWER_COPY.page} ${pageNumber}`}
      aria-current={active ? 'page' : undefined}
      className={`flex w-full flex-col items-center gap-1 rounded-md p-1 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
        active ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-accent'
      }`}
    >
      <span className="relative block overflow-hidden rounded border border-border/60 bg-white shadow-sm">
        <canvas
          ref={canvasRef}
          className="block h-auto w-[72px]"
          style={{ aspectRatio: status === 'ready' ? undefined : '3 / 4' }}
          aria-hidden="true"
        />
        {status === 'rendering' || status === 'idle' ? (
          <span className="absolute inset-0 grid place-items-center bg-background/50">
            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
          </span>
        ) : null}
        {status === 'failed' ? (
          <span className="absolute inset-0 grid place-items-center bg-background/70 text-[10px]">
            {pageNumber}
          </span>
        ) : null}
      </span>
      <span className="font-digits text-[10px] tabular-nums">{pageNumber}</span>
    </button>
  );
}

/** The collapsible page rail beside the document. */
export function ViewerPdfThumbnails({
  pageCount,
  rotation,
  currentPage,
  getPage,
  onSelect,
}: {
  pageCount: number;
  rotation: number;
  currentPage: number;
  getPage: (pageNumber: number) => Promise<PDFPageProxy>;
  onSelect: (pageNumber: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    <aside
      ref={scrollRef}
      aria-label={FILE_VIEWER_COPY.thumbnails}
      className="viewer-thumbnails flex w-24 shrink-0 flex-col gap-1 overflow-y-auto border-e border-border/60 bg-background/40 p-1.5"
    >
      {Array.from({ length: pageCount }, (_, index) => {
        const pageNumber = index + 1;
        return (
          <PdfThumbnail
            key={`${pageNumber}-${rotation}`}
            pageNumber={pageNumber}
            getPage={getPage}
            rotation={rotation}
            active={pageNumber === currentPage}
            scrollRoot={scrollRef}
            onSelect={onSelect}
          />
        );
      })}
    </aside>
  );
}
