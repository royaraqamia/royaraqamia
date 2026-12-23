'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';
import { pdfScaleForZoom, pdfViewportRotation, type PdfPageBox, type PdfZoom } from './pdf-layout';
import { segmentPdfHighlights, type PdfPageMatch } from './pdf-search';

/** The distance ahead of the viewport at which a page starts rasterizing. */
const PAGE_ROOT_MARGIN = '800px 0px';
const EMPTY_MATCHES: readonly PdfPageMatch[] = [];

interface RenderedLayer {
  readonly divs: HTMLElement[];
  readonly items: string[];
}

function reducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isCancelledRender(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'RenderingCancelledException'
  );
}

/**
 * Repaints one page's text layer with search marks without replacing the
 * PDF.js spans: their positioning is what keeps selection and marks over the
 * right words. The original item strings are the source of truth, so moving
 * between results only changes which mark carries the active class.
 */
export function paintPageHighlights(
  divs: readonly HTMLElement[],
  items: readonly string[],
  matches: readonly PdfPageMatch[],
  activeId: number | null
): void {
  const grouped = segmentPdfHighlights(items, matches);
  for (let index = 0; index < divs.length; index += 1) {
    const div = divs[index];
    const item = items[index];
    if (!div || item === undefined) continue;
    const highlights = grouped[index] ?? [];
    div.textContent = '';
    if (highlights.length === 0) {
      div.textContent = item;
      continue;
    }

    let cursor = 0;
    for (const highlight of highlights) {
      const start = Math.max(0, Math.min(item.length, highlight.start));
      const end = Math.max(start, Math.min(item.length, highlight.end));
      if (start > cursor) div.append(document.createTextNode(item.slice(cursor, start)));
      if (end > start) {
        const mark = document.createElement('mark');
        mark.className =
          highlight.id === activeId
            ? 'viewer-search-hit viewer-search-hit-active'
            : 'viewer-search-hit';
        mark.dataset.matchId = String(highlight.id);
        mark.textContent = item.slice(start, end);
        div.append(mark);
      }
      cursor = Math.max(cursor, end);
    }
    if (cursor < item.length) div.append(document.createTextNode(item.slice(cursor)));
  }
}

export interface ViewerPdfPageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  getPage: (pageNumber: number) => Promise<PDFPageProxy>;
  userRotation: number;
  zoom: PdfZoom;
  hostSize: PdfPageBox;
  /** The rotated, scaled box to reserve before this page's own size is known. */
  placeholder: PdfPageBox;
  scrollRoot: RefObject<HTMLDivElement | null>;
  matches: readonly PdfPageMatch[];
  activeMatchId: number | null;
  /** The member asked for server-rendered page pictures instead of PDF.js canvas. */
  imageMode?: boolean;
  /** The server-rendered PNG for this page, when the surface offers one. */
  previewSrc?: string | null;
}

/**
 * One page of the PDF reader. Each page owns its canvas, text layer, render
 * task and error state, so a page that fails can be tried again without
 * tearing down the document or disturbing the pages around it. The page only
 * rasterizes once it is near the scroll viewport.
 */
export function ViewerPdfPage({
  doc,
  pageNumber,
  getPage,
  userRotation,
  zoom,
  hostSize,
  placeholder,
  scrollRoot,
  matches = EMPTY_MATCHES,
  activeMatchId,
  imageMode = false,
  previewSrc = null,
}: ViewerPdfPageProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<RenderedLayer | null>(null);
  const matchesRef = useRef(matches);
  const activeMatchRef = useRef(activeMatchId);
  const revealedRef = useRef<number | null>(null);

  const [near, setNear] = useState(false);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'ready' | 'failed'>('idle');
  const [layout, setLayout] = useState<PdfPageBox | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [autoImage, setAutoImage] = useState(false);

  matchesRef.current = matches;
  activeMatchRef.current = activeMatchId;

  const box = layout ?? placeholder;

  useEffect(() => {
    if (near) return;
    const node = wrapperRef.current;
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
      { root: scrollRoot.current, rootMargin: PAGE_ROOT_MARGIN }
    );

    // A hidden or unlaid-out surface cannot be judged; drawing immediately is
    // the same fallback the chat image uses and keeps print/hidden viewers honest.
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
    let textLayer: { cancel?: () => void } | null = null;

    setStatus('rendering');
    layerRef.current = null;
    revealedRef.current = null;

    void (async () => {
      try {
        const page = await getPage(pageNumber);
        if (cancelled) return;

        const rotation = pdfViewportRotation(page.rotate ?? 0, userRotation);
        const natural = page.getViewport({ scale: 1, rotation });
        const scale = pdfScaleForZoom(zoom, natural, hostSize);
        const viewport = page.getViewport({ scale, rotation });
        if (cancelled) return;

        setLayout({ width: viewport.width, height: viewport.height });

        async function buildTextLayer(): Promise<void> {
          const textLayerElement = textLayerRef.current;
          if (!textLayerElement) return;
          textLayerElement.replaceChildren();
          textLayerElement.style.setProperty('--scale-factor', String(viewport.scale));
          const pdfjs = await import('pdfjs-dist');
          if (cancelled) return;
          const layer = new pdfjs.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textLayerElement,
            viewport,
          });
          textLayer = layer;
          await layer.render();
          if (cancelled) return;
          layerRef.current = {
            divs: [...layer.textDivs],
            items: [...layer.textContentItemsStr],
          };
          paintPageHighlights(
            layerRef.current.divs,
            layerRef.current.items,
            matchesRef.current,
            activeMatchRef.current
          );
        }

        if (imageMode) {
          if (!previewSrc) {
            setStatus('failed');
            return;
          }
          // Keep the text layer over the server picture so selection, search
          // and screen-reader copy stay as good as the vector document's.
          try {
            await buildTextLayer();
          } catch {
            if (cancelled) return;
          }
          if (cancelled) return;
          setStatus('ready');
          revealActiveMatch();
          return;
        }

        const canvas = canvasRef.current;
        if (!canvas || !textLayerRef.current) return;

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

        await buildTextLayer();
        if (cancelled) return;
        setStatus('ready');
        revealActiveMatch();
      } catch (error) {
        if (cancelled || isCancelledRender(error)) return;
        if (previewSrc) {
          if (!imageMode) setAutoImage(true);
          setStatus('ready');
        } else {
          setStatus('failed');
        }
      }
    })();

    function revealActiveMatch(force = true): void {
      const active = activeMatchRef.current;
      if (active === null) return;
      if (!force && revealedRef.current === active) return;
      const mark = wrapperRef.current?.querySelector<HTMLElement>(
        `mark[data-match-id="${active}"]`
      );
      if (!mark) return;
      revealedRef.current = active;
      mark.scrollIntoView?.({
        block: 'center',
        inline: 'nearest',
        behavior: reducedMotion() ? 'auto' : 'smooth',
      });
    }

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // A completed or already-cancelled task has nothing left to stop.
      }
      try {
        textLayer?.cancel?.();
      } catch {
        // A finished text layer cannot be cancelled; nothing is pending.
      }
      layerRef.current = null;
    };
    // `zoom` is compared by the values above; keeping the object out of the
    // deps would hide a changed percentage from exhaustive-deps.
  }, [
    doc,
    pageNumber,
    getPage,
    userRotation,
    zoom,
    hostSize,
    near,
    retryKey,
    imageMode,
    previewSrc,
  ]);

  useEffect(() => {
    const data = layerRef.current;
    if (!data) return;
    paintPageHighlights(data.divs, data.items, matches, activeMatchId);
    if (activeMatchId === null) {
      revealedRef.current = null;
      return;
    }
    if (revealedRef.current === activeMatchId) return;
    const mark = wrapperRef.current?.querySelector<HTMLElement>(
      `mark[data-match-id="${activeMatchId}"]`
    );
    if (!mark) return;
    revealedRef.current = activeMatchId;
    mark.scrollIntoView?.({
      block: 'center',
      inline: 'nearest',
      behavior: reducedMotion() ? 'auto' : 'smooth',
    });
  }, [matches, activeMatchId]);

  const showingImage = Boolean(previewSrc) && (imageMode || autoImage) && status === 'ready';

  return (
    <div
      ref={wrapperRef}
      data-page={pageNumber}
      className="viewer-page mx-auto overflow-hidden rounded-md bg-muted/15"
      style={{ width: box.width, height: box.height }}
      aria-busy={status === 'rendering'}
    >
      <canvas
        ref={canvasRef}
        role={showingImage ? 'presentation' : 'img'}
        aria-label={showingImage ? undefined : `${FILE_VIEWER_COPY.page} ${pageNumber}`}
        aria-hidden={showingImage || undefined}
        className={`block h-full w-full rounded-md bg-white shadow-lg ${
          showingImage ? 'invisible' : ''
        }`}
      />
      <div ref={textLayerRef} className="viewer-text-layer" />
      {showingImage ? (
        <img
          src={previewSrc!}
          alt={`${FILE_VIEWER_COPY.page} ${pageNumber}`}
          draggable={false}
          className="absolute inset-0 h-full w-full rounded-md bg-white object-fill shadow-lg select-none"
          onError={() => setStatus('failed')}
        />
      ) : null}

      {status === 'rendering' ? (
        <div
          role="status"
          aria-label={`${FILE_VIEWER_COPY.renderingPage} ${pageNumber}`}
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-background/45 text-xs text-muted-foreground"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/90 px-2.5 py-1 shadow-sm">
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            <span className="font-digits">{pageNumber}</span>
          </span>
        </div>
      ) : null}

      {status === 'failed' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-3 text-center text-xs text-muted-foreground">
          <p>{FILE_VIEWER_COPY.pageFailed}</p>
          <button
            type="button"
            onClick={() => {
              setAutoImage(false);
              setStatus('rendering');
              setRetryKey((value) => value + 1);
            }}
            aria-label={`${FILE_VIEWER_COPY.retryPage} ${pageNumber}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1 text-xs text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RefreshCw size={12} aria-hidden="true" />
            {FILE_VIEWER_COPY.retry}
          </button>
        </div>
      ) : null}
    </div>
  );
}
