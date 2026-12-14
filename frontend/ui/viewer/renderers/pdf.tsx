'use client';

import { useEffect, useRef, useState } from 'react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

/**
 * The PDF renderer is loaded only when a PDF is actually opened: PDF.js and
 * its 1.4 MB worker are the heaviest thing this viewer can bring in, and a
 * chat that only holds pictures must never pay for them.
 *
 * The worker is served from our own origin because the site's CSP permits
 * `worker-src 'self' blob:` and nothing else (`scripts/copy-pdf-worker.mjs`).
 * The URL handed in is a 60-second signed URL; PDF.js range-requests it and
 * the page never holds more than the pages it has drawn.
 */
const MAX_PAGES = 20;
const VIEW_SCALE = 1.5;

export function ViewerPdf({ url, name }: { url: string; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    const node = host.current;
    let cancelled = false;
    let pdfDocument: Awaited<ReturnType<typeof openPdf>> | null = null;
    let loadingTask: ReturnType<typeof pdfjsGetDocument> | null = null;
    let pdfjs: typeof import('pdfjs-dist') | null = null;
    const renderTasks: { cancel: () => void }[] = [];
    // The pages this effect appended. The host's own children belong to React
    // (the loading and unreadable lines), so cleanup removes these and only
    // these: emptying the host made React's next update throw `removeChild`.
    const wrappers: HTMLDivElement[] = [];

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

    async function draw() {
      setState('loading');
      try {
        pdfDocument = await openPdf();
        if (cancelled) {
          void loadingTask?.destroy();
          return;
        }

        const pages = Math.min(pdfDocument.numPages, MAX_PAGES);
        for (let index = 1; index <= pages; index += 1) {
          const page = await pdfDocument.getPage(index);
          if (cancelled) return;
          const natural = page.getViewport({ scale: 1 });
          // A phone's viewport is narrower than a page; fit first, then cap at
          // the reading scale so the text layer's coordinates stay exact.
          const fit = Math.min(
            VIEW_SCALE,
            Math.max(0.35, (window.innerWidth - 32) / natural.width)
          );
          const viewport = page.getViewport({ scale: fit });
          const dpr = Math.min(2, window.devicePixelRatio || 1);

          const wrapper = document.createElement('div');
          wrapper.className = 'viewer-page mx-auto';
          wrapper.style.width = `${viewport.width}px`;
          wrapper.style.height = `${viewport.height}px`;
          wrapper.setAttribute('data-page', String(index));

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;
          canvas.className = 'rounded-md bg-white shadow-lg';
          canvas.setAttribute('aria-label', `${FILE_VIEWER_COPY.page} ${index}`);
          wrapper.appendChild(canvas);

          const textLayer = document.createElement('div');
          textLayer.className = 'viewer-text-layer';
          textLayer.style.setProperty('--scale-factor', String(fit));
          wrapper.appendChild(textLayer);
          node?.appendChild(wrapper);
          wrappers.push(wrapper);

          // PDF.js 6 renders onto the canvas itself and takes the device-pixel
          // ratio as a transform, so the context is never scaled by hand.
          const task = page.render({
            canvas,
            viewport,
            transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
          });
          renderTasks.push(task);
          await task.promise;

          if (!pdfjs) throw new Error('pdf worker is missing');
          const layer = new pdfjs.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textLayer,
            viewport,
          });
          await layer.render();
        }
        if (!cancelled) setState('ready');
      } catch {
        if (!cancelled) setState('failed');
      }
    }

    void draw();

    return () => {
      cancelled = true;
      for (const task of renderTasks) task.cancel();
      for (const wrapper of wrappers) wrapper.remove();
      // The loading task owns the document and the worker; destroying the
      // document alone no longer exists in PDF.js 6.
      if (loadingTask) void loadingTask.destroy();
    };
  }, [url, name]);

  return (
    <div
      ref={host}
      className="viewer-pages dialog-scrollbar h-full w-full space-y-4 overflow-y-auto p-4"
      aria-label={name}
    >
      {state === 'loading' && (
        <p className="p-6 text-sm text-muted-foreground">{FILE_VIEWER_COPY.loading}</p>
      )}
      {state === 'failed' && (
        <p className="p-6 text-sm text-muted-foreground">{FILE_VIEWER_COPY.unreadable}</p>
      )}
    </div>
  );
}
