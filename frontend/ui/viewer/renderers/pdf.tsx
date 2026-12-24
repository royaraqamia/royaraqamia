'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Loader2,
  PanelLeft,
  RotateCcw,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

import { toLatinDigits } from '@/shared/contracts/text';
import { FILE_VIEWER_COPY } from '../file-viewer-copy';
import {
  nextPdfRotation,
  PDF_ZOOM_PERCENTAGES,
  pdfScaleForZoom,
  pdfZoomFromValue,
  pdfZoomValue,
  rotatePageBox,
  type PdfPageBox,
  type PdfZoom,
} from './pdf-layout';
import { ViewerPdfPage } from './pdf-page';
import { ViewerPdfPassword } from './pdf-password';
import {
  findPdfMatches,
  normalizePdfQuery,
  pdfPageItemStrings,
  type PdfPageMatch,
} from './pdf-search';
import { ViewerPdfThumbnails } from './pdf-thumbnails';

const EMPTY_PAGE_MATCHES: readonly PdfPageMatch[] = [];
const SEARCH_DEBOUNCE_MS = 120;
/** Above this size PDF.js fetches only the byte ranges the visible page needs. */
const LARGE_PDF_BYTES = 8 * 1024 * 1024;
const ICON_BUTTON =
  'grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function reducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function passwordExceptionCode(error: unknown): 1 | 2 | null {
  if (typeof error !== 'object' || error === null) return null;
  const candidate = error as { name?: unknown; code?: unknown };
  if (candidate.name !== 'PasswordException') return null;
  return candidate.code === 2 ? 2 : 1;
}

interface LoadAttempt {
  readonly key: number;
  readonly password?: string;
}

interface ToolbarButtonProps {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ToolbarButton({ label, pressed, disabled, onClick, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      className={`${ICON_BUTTON} ${pressed ? 'bg-accent text-foreground' : ''}`}
    >
      {children}
    </button>
  );
}

/**
 * The in-app PDF reader. PDF.js stays behind this renderer's lazy import, and
 * each page owns its own canvas, text layer and failure state so long documents
 * stay responsive and a single bad page never takes the whole file down.
 *
 * The toolbar follows the conventions readers already expect from browser and
 * desktop PDF viewers: page jump/thumbnails, fit-width/fit-page/percentage
 * zoom, rotate and reset, in-document search with next/previous, and a focused
 * password prompt instead of a generic error for encrypted files.
 */
export function ViewerPdf({
  url,
  name,
  byteSize = 0,
  resolvePreviewUrl,
  onError,
  onCancel,
}: {
  url: string;
  name: string;
  /** The file's size, so huge documents fetch by range instead of eagerly. */
  byteSize?: number;
  resolvePreviewUrl?: (page: number, rotation?: number) => string | null;
  onError?: () => void;
  onCancel?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const pageCacheRef = useRef(new Map<number, Promise<PDFPageProxy>>());
  const onErrorRef = useRef(onError);
  const currentPageRef = useRef(1);
  const wasSearchOpenRef = useRef(false);
  onErrorRef.current = onError;

  const [attempt, setAttempt] = useState<LoadAttempt>({ key: 0 });
  const [phase, setPhase] = useState<'loading' | 'ready' | 'password'>('loading');
  const [passwordReason, setPasswordReason] = useState<'needed' | 'incorrect'>('needed');
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [firstBox, setFirstBox] = useState<PdfPageBox>({ width: 595, height: 842 });
  const [loadProgress, setLoadProgress] = useState<number | null>(null);
  const [hostSize, setHostSize] = useState<PdfPageBox>({ width: 800, height: 600 });

  const [currentPage, setCurrentPage] = useState(1);
  const [pageDraft, setPageDraft] = useState('1');
  const [zoom, setZoom] = useState<PdfZoom>({ mode: 'fit-width' });
  const [rotation, setRotation] = useState(0);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  // Vector rendering is the fast default; server page pictures stay one tap
  // away and catch any page that PDF.js cannot draw (broken fonts, bad data).
  const [imageMode, setImageMode] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchMatches, setSearchMatches] = useState<PdfPageMatch[]>([]);
  const [searchStatus, setSearchStatus] = useState<'idle' | 'searching' | 'done'>('idle');
  const [activeMatchId, setActiveMatchId] = useState<number | null>(null);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchInput('');
  }, []);

  // Load (or reload after a password attempt) the document. The loading task
  // owns the PDF.js worker and document, so the cleanup destroys both.
  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    pageCacheRef.current = new Map();
    setPhase('loading');
    setDoc(null);
    setPageCount(0);
    setLoadProgress(null);

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        task = pdfjs.getDocument({
          url,
          // malformed embedded subsets (overlapping Arabic glyphs or dropped
          // narrow glyphs) draw through the built-in glyph path renderer rather
          // than browser FontFace — the same path Node's preview uses.
          disableFontFace: true,
          useSystemFonts: false,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          ...(byteSize > LARGE_PDF_BYTES ? { disableAutoFetch: true, disableStream: true } : {}),
          ...(attempt.password !== undefined ? { password: attempt.password } : {}),
        });
        task.onProgress = (progress: { loaded: number; total: number }) => {
          if (cancelled || !(progress.total > 0)) return;
          setLoadProgress(
            Math.max(0, Math.min(100, Math.round((progress.loaded / progress.total) * 100)))
          );
        };
        const loaded = await task.promise;
        if (cancelled) {
          void task.destroy();
          return;
        }
        const first = await loaded.getPage(1);
        if (cancelled) return;
        const firstViewport = first.getViewport({ scale: 1 });
        pageCacheRef.current = new Map([[1, Promise.resolve(first)]]);
        setFirstBox({ width: firstViewport.width, height: firstViewport.height });
        setCurrentPage(1);
        currentPageRef.current = 1;
        setPageDraft('1');
        setDoc(loaded);
        setPageCount(loaded.numPages);
        setPhase('ready');
      } catch (error) {
        if (cancelled) return;
        const failedTask = task;
        task = null;
        if (failedTask) {
          void Promise.resolve(failedTask.destroy()).catch(() => {});
        }
        const passwordCode = passwordExceptionCode(error);
        if (passwordCode !== null) {
          setPasswordReason(passwordReasonFor(passwordCode, attempt.password));
          setPhase('password');
          return;
        }
        onErrorRef.current?.();
      }
    })();

    return () => {
      cancelled = true;
      if (task) void Promise.resolve(task.destroy()).catch(() => {});
    };
  }, [url, byteSize, attempt]);

  const getPage = useCallback(
    (pageNumber: number): Promise<PDFPageProxy> => {
      if (!doc) return Promise.reject(new Error('pdf is not loaded'));
      const cache = pageCacheRef.current;
      const existing = cache.get(pageNumber);
      if (existing) return existing;
      const request = doc.getPage(pageNumber);
      cache.set(pageNumber, request);
      void request.catch(() => {
        if (cache.get(pageNumber) === request) cache.delete(pageNumber);
      });
      return request;
    },
    [doc]
  );

  // The page host is only mounted once the document is ready; observe its size
  // so fit-width and fit-page follow a resized window or a split view.
  useEffect(() => {
    if (phase !== 'ready') return;
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const width = host.clientWidth || 800;
      const height = host.clientHeight || 600;
      setHostSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [phase]);

  useEffect(() => {
    currentPageRef.current = currentPage;
    setPageDraft(String(currentPage));
  }, [currentPage]);

  const goToPage = useCallback(
    (target: number) => {
      const total = Math.max(1, pageCount);
      const page = Math.max(1, Math.min(total, Math.floor(target)));
      const host = hostRef.current;
      const wrapper = host?.querySelector<HTMLElement>(`[data-page="${page}"]`);
      wrapper?.scrollIntoView?.({
        block: 'start',
        inline: 'nearest',
        behavior: reducedMotion() ? 'auto' : 'smooth',
      });
      currentPageRef.current = page;
      setCurrentPage(page);
      setPageDraft(String(page));
    },
    [pageCount]
  );

  // Keep the page counter and input in step with the scroll position.
  useEffect(() => {
    if (phase !== 'ready') return;
    const host = hostRef.current;
    if (!host) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = host.scrollTop + host.clientHeight * 0.35;
      let current = 1;
      for (const node of Array.from(host.querySelectorAll<HTMLElement>('[data-page]'))) {
        if (node.offsetTop <= top) current = Number(node.dataset.page ?? 1);
        else break;
      }
      setCurrentPage((previous) => (previous === current ? previous : current));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    host.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      host.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [phase, pageCount]);

  // Document search scans pages through PDF.js' worker asynchronously, one
  // page at a time, and drops the whole pass if the query changes underneath it.
  useEffect(() => {
    if (!doc || !searchOpen) {
      setSearchMatches([]);
      setSearchStatus('idle');
      setActiveMatchId(null);
      return;
    }
    const query = normalizePdfQuery(searchInput);
    if (!query) {
      setSearchMatches([]);
      setSearchStatus('idle');
      setActiveMatchId(null);
      return;
    }

    let cancelled = false;
    setSearchMatches([]);
    setActiveMatchId(null);
    setSearchStatus('searching');

    const timer = window.setTimeout(() => {
      void (async () => {
        const found: PdfPageMatch[] = [];
        let nextId = 0;
        try {
          for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
            if (cancelled) return;
            const page = await getPage(pageNumber);
            if (cancelled) return;
            const content = await page.getTextContent();
            if (cancelled) return;
            const pageText = pdfPageItemStrings(content.items).join('');
            for (const range of findPdfMatches(pageText, query)) {
              found.push({
                page: pageNumber,
                start: range.start,
                end: range.end,
                id: nextId,
              });
              nextId += 1;
            }
          }
        } catch {
          if (cancelled) return;
        }
        if (cancelled) return;
        setSearchMatches(found);
        setSearchStatus('done');
        if (found.length === 0) {
          setActiveMatchId(null);
          return;
        }
        const from = currentPageRef.current;
        const first = found.find((match) => match.page >= from) ?? found[0]!;
        setActiveMatchId(first.id);
        if (first.page !== from) goToPage(first.page);
      })();
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc, searchOpen, searchInput, getPage, goToPage]);

  useEffect(() => {
    if (phase !== 'ready') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.select(), 0);
      } else if (event.key === 'Escape' && searchOpen) {
        closeSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, searchOpen, closeSearch]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    } else if (wasSearchOpenRef.current) {
      searchToggleRef.current?.focus();
    }
    wasSearchOpenRef.current = searchOpen;
  }, [searchOpen]);

  const matchesByPage = useMemo(() => {
    const grouped = new Map<number, PdfPageMatch[]>();
    for (const match of searchMatches) {
      const list = grouped.get(match.page);
      if (list) list.push(match);
      else grouped.set(match.page, [match]);
    }
    return grouped;
  }, [searchMatches]);

  const rotatedFirstBox = useMemo(() => rotatePageBox(firstBox, rotation), [firstBox, rotation]);
  const placeholder = useMemo<PdfPageBox>(() => {
    const scale = pdfScaleForZoom(zoom, rotatedFirstBox, hostSize);
    return {
      width: Math.max(1, rotatedFirstBox.width * scale),
      height: Math.max(1, rotatedFirstBox.height * scale),
    };
  }, [zoom, rotatedFirstBox, hostSize]);

  const activeMatchIndex = searchMatches.findIndex((match) => match.id === activeMatchId);
  const normalizedQuery = normalizePdfQuery(searchInput);

  function stepMatch(delta: number) {
    if (searchMatches.length === 0) return;
    const index = activeMatchIndex < 0 ? (delta > 0 ? -1 : 0) : activeMatchIndex;
    const nextIndex = (index + delta + searchMatches.length) % searchMatches.length;
    const next = searchMatches[nextIndex];
    if (!next) return;
    setActiveMatchId(next.id);
    if (next.page !== currentPageRef.current) goToPage(next.page);
  }

  function commitPageDraft() {
    const digits = toLatinDigits(pageDraft).replace(/[^0-9]/g, '');
    const parsed = digits.length > 0 ? Number(digits) : Number.NaN;
    if (Number.isFinite(parsed) && parsed >= 1) {
      goToPage(parsed);
    } else {
      setPageDraft(String(currentPage));
    }
  }

  function resetView() {
    setZoom({ mode: 'fit-width' });
    setRotation(0);
    if (pageCount > 0) goToPage(currentPageRef.current);
  }

  function submitPassword(password: string) {
    setAttempt((previous) => ({ key: previous.key + 1, password }));
  }

  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      stepMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    }
  }

  let searchSummary: string | null = null;
  if (searchOpen && normalizedQuery) {
    if (searchStatus === 'searching') {
      searchSummary = FILE_VIEWER_COPY.searching;
    } else if (searchStatus === 'done') {
      searchSummary =
        searchMatches.length === 0
          ? FILE_VIEWER_COPY.noMatches
          : `${(activeMatchIndex >= 0 ? activeMatchIndex : 0) + 1} ${FILE_VIEWER_COPY.of} ${searchMatches.length}`;
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {phase === 'loading' ? (
        <div
          className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          <span>{FILE_VIEWER_COPY.loading}</span>
          {loadProgress !== null ? (
            <div className="flex flex-col items-center gap-1">
              <div
                role="progressbar"
                aria-label={FILE_VIEWER_COPY.loading}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={loadProgress}
                className="h-1.5 w-40 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${loadProgress}%` }}
                />
              </div>
              <span className="font-digits text-[11px] tabular-nums">{loadProgress}%</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === 'password' ? (
        <ViewerPdfPassword
          reason={passwordReason}
          onSubmit={submitPassword}
          onCancel={() => {
            if (onCancel) onCancel();
            else onErrorRef.current?.();
          }}
        />
      ) : null}

      {phase === 'ready' && doc ? (
        <>
          <div
            role="toolbar"
            aria-label={FILE_VIEWER_COPY.documentTools}
            className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-border/60 bg-background/70 px-2 py-1"
          >
            <div className="flex items-center gap-0.5">
              <ToolbarButton
                label={FILE_VIEWER_COPY.thumbnails}
                pressed={thumbsOpen}
                onClick={() => setThumbsOpen((current) => !current)}
              >
                <PanelLeft size={16} aria-hidden="true" />
              </ToolbarButton>
              <button
                ref={searchToggleRef}
                type="button"
                onClick={() => setSearchOpen((current) => !current)}
                aria-label={FILE_VIEWER_COPY.searchDocument}
                aria-pressed={searchOpen}
                title={FILE_VIEWER_COPY.searchDocument}
                className={`${ICON_BUTTON} ${searchOpen ? 'bg-accent text-foreground' : ''}`}
              >
                <Search size={16} aria-hidden="true" />
              </button>
              {resolvePreviewUrl ? (
                <ToolbarButton
                  label={imageMode ? FILE_VIEWER_COPY.documentView : FILE_VIEWER_COPY.pagesAsImages}
                  pressed={imageMode}
                  onClick={() => {
                    setImageMode((current) => !current);
                  }}
                >
                  <ImageIcon size={16} aria-hidden="true" />
                </ToolbarButton>
              ) : null}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => goToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                aria-label={FILE_VIEWER_COPY.previousPage}
                title={FILE_VIEWER_COPY.previousPage}
                className={ICON_BUTTON}
              >
                <ChevronUp size={16} aria-hidden="true" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={pageDraft}
                onChange={(event) =>
                  setPageDraft(toLatinDigits(event.target.value).replace(/[^0-9]/g, ''))
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitPageDraft();
                  }
                }}
                onBlur={() => {
                  if (pageDraft !== String(currentPage)) commitPageDraft();
                }}
                aria-label={FILE_VIEWER_COPY.pageNumber}
                className="font-digits h-8 w-10 rounded-lg border border-border/60 bg-background px-1 text-center text-xs tabular-nums text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              />
              <span className="font-digits text-xs text-muted-foreground tabular-nums">
                {FILE_VIEWER_COPY.of} {pageCount}
              </span>
              <button
                type="button"
                onClick={() => goToPage(currentPage + 1)}
                disabled={currentPage >= pageCount}
                aria-label={FILE_VIEWER_COPY.nextPage}
                title={FILE_VIEWER_COPY.nextPage}
                className={ICON_BUTTON}
              >
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <select
                aria-label={FILE_VIEWER_COPY.zoom}
                title={FILE_VIEWER_COPY.zoom}
                value={pdfZoomValue(zoom)}
                onChange={(event) => setZoom(pdfZoomFromValue(event.target.value))}
                className="font-digits h-8 max-w-32 rounded-lg border border-border/60 bg-background px-1.5 text-xs text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <option value="fit-width">{FILE_VIEWER_COPY.zoomFitWidth}</option>
                <option value="fit-page">{FILE_VIEWER_COPY.zoomFitPage}</option>
                {PDF_ZOOM_PERCENTAGES.map((percent) => (
                  <option key={percent} value={String(percent)}>
                    {percent}%
                  </option>
                ))}
              </select>
              <ToolbarButton
                label={FILE_VIEWER_COPY.rotate}
                onClick={() => setRotation(nextPdfRotation)}
              >
                <RotateCw size={16} aria-hidden="true" />
              </ToolbarButton>
              <ToolbarButton label={FILE_VIEWER_COPY.resetView} onClick={resetView}>
                <RotateCcw size={16} aria-hidden="true" />
              </ToolbarButton>
            </div>
          </div>

          {searchOpen ? (
            <div
              role="search"
              className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/60 bg-background/60 px-2 py-1"
            >
              <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder={FILE_VIEWER_COPY.searchDocument}
                aria-label={FILE_VIEWER_COPY.searchDocument}
                dir="auto"
                className="min-w-24 flex-1 rounded-lg bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              />
              {searchSummary ? (
                <span
                  className="font-digits shrink-0 text-[11px] tabular-nums text-muted-foreground"
                  aria-live="polite"
                >
                  {searchSummary}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => stepMatch(-1)}
                disabled={searchMatches.length === 0}
                aria-label={FILE_VIEWER_COPY.searchPrevious}
                title={FILE_VIEWER_COPY.searchPrevious}
                className={ICON_BUTTON}
              >
                <ChevronUp size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => stepMatch(1)}
                disabled={searchMatches.length === 0}
                aria-label={FILE_VIEWER_COPY.searchNext}
                title={FILE_VIEWER_COPY.searchNext}
                className={ICON_BUTTON}
              >
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={closeSearch}
                aria-label={FILE_VIEWER_COPY.searchClose}
                title={FILE_VIEWER_COPY.searchClose}
                className={ICON_BUTTON}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1">
            {thumbsOpen ? (
              <ViewerPdfThumbnails
                pageCount={pageCount}
                rotation={rotation}
                currentPage={currentPage}
                getPage={getPage}
                onSelect={goToPage}
              />
            ) : null}
            <div
              ref={hostRef}
              className="viewer-pages dialog-scrollbar min-h-0 min-w-0 flex-1 overflow-auto p-4"
              aria-label={name}
            >
              <div className="relative flex flex-col items-stretch gap-4">
                {Array.from({ length: pageCount }, (_, index) => {
                  const pageNumber = index + 1;
                  return (
                    <ViewerPdfPage
                      key={pageNumber}
                      doc={doc}
                      pageNumber={pageNumber}
                      getPage={getPage}
                      userRotation={rotation}
                      zoom={zoom}
                      hostSize={hostSize}
                      placeholder={placeholder}
                      scrollRoot={hostRef}
                      matches={matchesByPage.get(pageNumber) ?? EMPTY_PAGE_MATCHES}
                      activeMatchId={activeMatchId}
                      imageMode={imageMode}
                      previewSrc={resolvePreviewUrl?.(pageNumber, rotation) ?? null}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** A wrong password is a second PasswordException after a password was tried. */
function passwordReasonFor(code: 1 | 2, password: string | undefined): 'needed' | 'incorrect' {
  return code === 2 || password !== undefined ? 'incorrect' : 'needed';
}
