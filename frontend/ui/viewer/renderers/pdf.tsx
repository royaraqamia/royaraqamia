'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

/**
 * The PDF renderer is loaded only when a PDF is actually opened: PDF.js and its
 * worker are the heaviest thing this viewer can bring in, and a chat that only
 * holds pictures must never pay for them.
 *
 * Every page reserves its place, and only the pages near the scroll viewport are
 * rasterized (with their text layer) by an IntersectionObserver — so a long PDF
 * is reachable to its last page without rendering every canvas at once, the
 * pattern every large-document viewer uses. The signed URL lives a minute, and
 * PDF.js range-requests it; the page never holds more than the rendered pages.
 */
const VIEW_SCALE = 1.5;

export function ViewerPdf({
  url,
  name,
  onError,
}: {
  url: string;
  name: string;
  onError?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pagesHostRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const pagesHostRefNode = pagesHostRef.current;
    if (!pagesHostRefNode) return;
    const pagesHost: HTMLDivElement = pagesHostRefNode;

    let cancelled = false;
    let pdfDocument: Awaited<ReturnType<typeof openPdf>> | null = null;
    let loadingTask: ReturnType<typeof pdfjsGetDocument> | null = null;
    let pdfjs: typeof import('pdfjs-dist') | null = null;
    let observer: IntersectionObserver | null = null;
    let fit = 1;
    const renderTasks: { cancel: () => void }[] = [];
    const wrappers: HTMLDivElement[] = [];
    const rendered = new Set<number>();

    function pdfjsGetDocument(documentUrl: string) {
      if (!pdfjs) throw new Error('pdf worker is missing');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      return pdfjs.getDocument({ url: documentUrl });
    }

    async function openPdf() {
      pdfjs = await import('pdfjs-dist');
      loadingTask = pdfjsGetDocument(url);
      return loadingTask.promise;
    }

    async function renderPage(index: number, wrapper: HTMLDivElement) {
      if (cancelled || !pdfDocument || !pdfjs || rendered.has(index)) return;
      rendered.add(index);
      try {
        const page = await pdfDocument.getPage(index);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: fit });
        wrapper.style.width = `${viewport.width}px`;
        wrapper.style.height = `${viewport.height}px`;

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        canvas.className = 'rounded-md bg-white shadow-lg';
        canvas.setAttribute('aria-label', `${FILE_VIEWER_COPY.page} ${index}`);

        const textLayer = document.createElement('div');
        textLayer.className = 'viewer-text-layer';
        textLayer.style.setProperty('--scale-factor', String(fit));
        wrapper.replaceChildren(canvas, textLayer);

        // PDF.js 6 renders onto the canvas itself and takes the device-pixel
        // ratio as a transform, so the context is never scaled by hand.
        const task = page.render({
          canvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });
        renderTasks.push(task);
        await task.promise;
        if (cancelled) return;

        const layer = new pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textLayer,
          viewport,
        });
        await layer.render();
        wrapper.dataset.rendered = 'true';
      } catch {
        if (!cancelled) {
          setState('failed');
          onErrorRef.current?.();
        }
      }
    }

    async function draw() {
      setState('loading');
      setPageCount(0);
      setCurrentPage(1);
      try {
        pdfDocument = await openPdf();
        if (cancelled) {
          void loadingTask?.destroy();
          return;
        }

        const first = await pdfDocument.getPage(1);
        const natural = first.getViewport({ scale: 1 });
        fit = Math.min(
          VIEW_SCALE,
          Math.max(0.35, (Math.min(window.innerWidth, 960) - 32) / natural.width)
        );
        const firstViewport = first.getViewport({ scale: fit });
        const total = pdfDocument.numPages;
        setPageCount(total);

        if (typeof IntersectionObserver === 'undefined') {
          for (let index = 1; index <= total; index += 1) {
            const wrapper = document.createElement('div');
            wrapper.className = 'viewer-page mx-auto';
            wrapper.dataset.page = String(index);
            wrapper.style.width = `${firstViewport.width}px`;
            wrapper.style.height = `${firstViewport.height}px`;
            wrapper.style.backgroundColor = 'rgba(127, 127, 127, 0.08)';
            pagesHost.appendChild(wrapper);
            wrappers.push(wrapper);
            await renderPage(index, wrapper);
          }
        } else {
          observer = new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const wrapper = entry.target as HTMLDivElement;
                const index = Number(wrapper.dataset.page ?? 1);
                observer?.unobserve(wrapper);
                void renderPage(index, wrapper);
              }
            },
            { root: host, rootMargin: '600px 0px' }
          );

          for (let index = 1; index <= total; index += 1) {
            const wrapper = document.createElement('div');
            wrapper.className = 'viewer-page mx-auto';
            wrapper.dataset.page = String(index);
            wrapper.style.width = `${firstViewport.width}px`;
            wrapper.style.height = `${firstViewport.height}px`;
            wrapper.style.backgroundColor = 'rgba(127, 127, 127, 0.08)';
            pagesHost.appendChild(wrapper);
            wrappers.push(wrapper);
            if (index > 1) observer.observe(wrapper);
          }
        }

        await renderPage(1, wrappers[0]!);
        if (!cancelled) setState('ready');
      } catch {
        if (!cancelled) {
          setState('failed');
          onErrorRef.current?.();
        }
      }
    }

    void draw();

    return () => {
      cancelled = true;
      observer?.disconnect();
      for (const task of renderTasks) task.cancel();
      for (const wrapper of wrappers) wrapper.remove();
      // The loading task owns the document and the worker; destroying the
      // document alone no longer exists in PDF.js 6.
      if (loadingTask) void loadingTask.destroy();
    };
  }, [url, name]);

  // The scroll-to-page arrows and the counter live outside the effect that owns
  // the wrappers; they read the same host element the pages are appended into.
  function movePage(delta: number) {
    const next = Math.max(1, Math.min(pageCount, currentPage + delta));
    const target = pagesHostRef.current?.children[next - 1] as HTMLElement | undefined;
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onScroll = () => {
      const top = host.scrollTop + host.clientHeight * 0.35;
      let current = 1;
      for (const node of Array.from(pagesHostRef.current?.children ?? [])) {
        const wrapper = node as HTMLElement;
        if (wrapper.offsetTop <= top) current = Number(wrapper.dataset.page ?? 1);
        else break;
      }
      setCurrentPage((previous) => (previous === current ? previous : current));
    };
    host.addEventListener('scroll', onScroll, { passive: true });
    return () => host.removeEventListener('scroll', onScroll);
  }, [pageCount]);

  return (
    <div className="relative flex h-full w-full flex-col">
      {pageCount > 0 ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-2 text-xs text-muted-foreground">
          <button
            type="button"
            onClick={() => movePage(-1)}
            disabled={currentPage <= 1}
            aria-label={FILE_VIEWER_COPY.previous}
            className="rounded-full p-1 hover:bg-accent disabled:opacity-30"
          >
            <ChevronUp size={16} aria-hidden="true" />
          </button>
          <span className="font-digits tabular-nums" aria-live="polite">
            {FILE_VIEWER_COPY.page} {currentPage} {FILE_VIEWER_COPY.of} {pageCount}
          </span>
          <button
            type="button"
            onClick={() => movePage(1)}
            disabled={currentPage >= pageCount}
            aria-label={FILE_VIEWER_COPY.next}
            className="rounded-full p-1 hover:bg-accent disabled:opacity-30"
          >
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <div
        ref={hostRef}
        className="viewer-pages dialog-scrollbar min-h-0 flex-1 overflow-y-auto p-4"
        aria-label={name}
      >
        <div ref={pagesHostRef} className="space-y-4" />
      </div>
      {state === 'loading' ? (
        <div
          className="absolute inset-0 flex items-center justify-center gap-2 bg-background/70 p-6 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {FILE_VIEWER_COPY.loading}
        </div>
      ) : null}
      {state === 'failed' ? (
        <p className="absolute inset-0 flex items-center justify-center bg-background/70 p-6 text-sm text-muted-foreground">
          {FILE_VIEWER_COPY.unreadable}
        </p>
      ) : null}
    </div>
  );
}
