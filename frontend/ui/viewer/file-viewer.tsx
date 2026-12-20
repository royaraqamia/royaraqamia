'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Forward,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';

import { fetchAuthorized } from '@/frontend/transport/http';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import {
  FILE_VIEWER_TEXT_MAX_BYTES,
  fileViewerKind,
  fileViewerLanguage,
  fileViewerTextFits,
  type FileViewerItem,
  type FileViewerKind,
} from '@/shared/contracts/file-viewer';
import { FILE_VIEWER_COPY } from './file-viewer-copy';
import { useViewerGestures } from './use-viewer-gestures';
import { ViewerAudio, type ViewerAudioQueueItem } from './renderers/audio';
import { ViewerImage } from './renderers/image';
import { ViewerPdf } from './renderers/pdf';
import { ViewerText } from './renderers/text';
import { ViewerVideo } from './renderers/video';

export type { FileViewerItem } from '@/shared/contracts/file-viewer';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.closest('[contenteditable="true"], [role="search"], [role="toolbar"]') !== null;
}

interface FileViewerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: FileViewerItem[];
  index: number;
  onIndexChange: (index: number) => void;
  /** A staged file is still local: its viewer has nothing to hand to storage. */
  onDownload?: (item: FileViewerItem) => void;
  onForward?: (item: FileViewerItem) => void | Promise<void>;
  /** Set when the gallery is made of staged files the member can still remove. */
  onRemove?: (item: FileViewerItem) => void;
}

interface DocumentTextResponse {
  success: boolean;
  text: string;
  cut: string | null;
}

/**
 * One full-screen reader for every file in the app. The bubble stays an
 * inline thumbnail/waveform/chip; a tap promotes that file to this surface,
 * where the same file can be paged through, forwarded or downloaded without
 * handing it to another app (WhatsApp/Telegram's pattern).
 *
 * Nothing opened here is written to device storage. Signed URLs live for a
 * minute (`CHAT_ATTACHMENT_URL_TTL_SECONDS`), and an object URL made by the
 * thread's own cache is only read, never copied into a new one.
 */
export function FileViewer({
  open,
  onOpenChange,
  items,
  index,
  onIndexChange,
  onDownload,
  onForward,
  onRemove,
}: FileViewerProps) {
  const item = items[index] ?? null;
  const kind: FileViewerKind | null = useMemo(
    () => (item ? fileViewerKind(item.mimeType, item.fileName) : null),
    [item]
  );

  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [text, setText] = useState<{ value: string; cut: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  const hasPrevious = items.length > 1 && index > 0;
  const hasNext = items.length > 1 && index < items.length - 1;
  const audioQueue = useMemo<ViewerAudioQueueItem[]>(
    () =>
      items.flatMap((entry, galleryIndex) =>
        fileViewerKind(entry.mimeType, entry.fileName) === 'audio'
          ? [{ id: entry.id, fileName: entry.fileName, galleryIndex }]
          : []
      ),
    [items]
  );
  const goPrevious = useCallback(() => {
    if (hasPrevious) onIndexChange(index - 1);
  }, [hasPrevious, index, onIndexChange]);
  const goNext = useCallback(() => {
    if (hasNext) onIndexChange(index + 1);
  }, [hasNext, index, onIndexChange]);

  const { stageRef, imageRef, isZoomed, resetZoom, zoomIn, zoomOut } = useViewerGestures({
    itemKey: item?.id ?? null,
    onNext: goNext,
    onPrevious: goPrevious,
    onDismiss: () => onOpenChange(false),
    gesturesEnabled: open && kind === 'image',
  });

  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    setText(null);
    setCopied(false);
    if (!open || !item) return;

    void Promise.resolve()
      .then(() => item.resolveUrl())
      .then((resolved) => {
        if (!live) return;
        if (!resolved) setFailed(true);
        else setUrl(resolved);
      })
      .catch(() => {
        if (live) setFailed(true);
      });

    return () => {
      live = false;
    };
  }, [open, item, reloadKey]);

  // Code is read as text in the browser, with a byte ceiling so a file that
  // claims to be code cannot make the page hold an entire archive.
  useEffect(() => {
    let live = true;
    setText(null);
    if (!open || !url || kind !== 'code') return;
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('text read failed');
        const length = Number(response.headers.get('content-length') ?? 0);
        if (length > FILE_VIEWER_TEXT_MAX_BYTES) throw new Error('too large');
        const value = await response.text();
        if (!fileViewerTextFits(value)) throw new Error('too large');
        if (live) setText({ value, cut: null });
      })
      .catch((error: unknown) => {
        if (live && !(error instanceof DOMException && error.name === 'AbortError'))
          setFailed(true);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, url, kind]);

  // Documents use the same extractor the assistant uses, so the viewer never
  // reimplements a zip/xml reader and inherits its zip-bomb bounds.
  useEffect(() => {
    let live = true;
    setText(null);
    if (!open || !item || kind !== 'document') return;
    const query = new URLSearchParams();
    let path: string | null = null;
    if (item.mediaPath && item.conversationId) {
      query.set('conversationId', item.conversationId);
      query.set('path', item.mediaPath);
      query.set('mimeType', item.mimeType);
      path = `/api/chats/media/text?${query.toString()}`;
    } else if (item.conversationId) {
      path = `/api/chats/${encodeURIComponent(item.conversationId)}/attachments/${encodeURIComponent(item.id)}/text`;
    }
    if (!path) {
      setFailed(true);
      return;
    }
    const controller = new AbortController();
    void fetchAuthorized(path, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('document read failed');
        const body = (await response.json()) as DocumentTextResponse;
        if (live) setText({ value: body.text, cut: body.cut });
      })
      .catch((error: unknown) => {
        if (live && !(error instanceof DOMException && error.name === 'AbortError'))
          setFailed(true);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, item, kind, reloadKey]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      // The PDF toolbar and search live inside the viewer; arrow keys there
      // belong to the field or the document, not the gallery behind it.
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        // RTL gallery: a swipe or arrow towards the start goes back.
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goPrevious();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, goNext, goPrevious]);

  const visual = kind === 'image' || kind === 'video' || kind === 'pdf';
  const needsText = kind === 'code' || kind === 'document';

  async function copyText() {
    if (!text || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text.value);
      setCopied(true);
    } catch {
      // A refused clipboard leaves the words on screen; the member can select them.
    }
  }

  function retry() {
    setFailed(false);
    setReloadKey((value) => value + 1);
  }

  function renderStage() {
    if (!item) return null;
    if (failed) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm text-muted-foreground">{FILE_VIEWER_COPY.unreadable}</p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-2 rounded-full border border-border/60 px-4 py-2 text-sm text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <RefreshCw size={14} aria-hidden="true" />
            {FILE_VIEWER_COPY.retry}
          </button>
        </div>
      );
    }
    if ((visual && !url) || (needsText && !text)) {
      return (
        <div
          className="flex h-full items-center justify-center gap-2 p-6 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {FILE_VIEWER_COPY.loading}
        </div>
      );
    }

    switch (kind) {
      case 'image':
        return (
          <ViewerImage
            url={url!}
            name={item.fileName}
            isZoomed={isZoomed}
            stageRef={stageRef}
            imageRef={imageRef}
            onError={() => setFailed(true)}
          />
        );
      case 'audio':
        return (
          <ViewerAudio
            id={item.id}
            conversationId={item.conversationId}
            url={url!}
            name={item.fileName}
            transcript={item.transcript}
            queue={audioQueue}
            onSelectQueue={onIndexChange}
            onError={() => setFailed(true)}
          />
        );
      case 'video':
        return (
          <ViewerVideo
            key={item.id}
            id={item.id}
            url={url!}
            name={item.fileName}
            tracks={item.textTracks}
            resolveUrl={item.resolveUrl}
            onError={() => setFailed(true)}
          />
        );
      case 'pdf':
        return (
          <ViewerPdf
            key={item.id}
            url={url!}
            name={item.fileName}
            onError={() => setFailed(true)}
            onCancel={() => onOpenChange(false)}
          />
        );
      case 'code':
      case 'document':
        return (
          <ViewerText
            text={text!.value}
            cut={text!.cut}
            language={kind === 'code' ? fileViewerLanguage(item.fileName, item.mimeType) : null}
            name={item.fileName}
          />
        );
      default:
        return (
          <div className="flex flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="text-sm text-muted-foreground">{item.fileName}</p>
            {item.byteSize > 0 ? (
              <p className="font-digits text-xs text-muted-foreground" dir="ltr">
                {Math.ceil(item.byteSize / 1024)} KB
              </p>
            ) : null}
            {onDownload && (
              <button
                type="button"
                onClick={() => onDownload(item)}
                className="rounded-full border border-border/60 px-4 py-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                {FILE_VIEWER_COPY.download}
              </button>
            )}
          </div>
        );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        phone="sheet"
        className="gap-0 overflow-hidden p-0 sm:max-w-none sm:h-dvh"
      >
        <DialogTitle className="sr-only">
          {item?.fileName ?? FILE_VIEWER_COPY.attachment}
        </DialogTitle>
        <DialogDescription className="sr-only">{FILE_VIEWER_COPY.attachment}</DialogDescription>

        <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2 safe-area-inset-top">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={FILE_VIEWER_COPY.close}
            className="rounded-full p-2 hover:bg-accent"
          >
            <X className="size-5" />
          </button>
          <span className="min-w-0 flex-1 truncate text-sm" title={item?.fileName}>
            {item?.fileName}
          </span>
          {needsText && text && (
            <button
              type="button"
              onClick={() => void copyText()}
              aria-label={FILE_VIEWER_COPY.copy}
              title={copied ? FILE_VIEWER_COPY.copied : FILE_VIEWER_COPY.copy}
              className="rounded-full p-2 hover:bg-accent"
            >
              {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
            </button>
          )}
          {onForward && item && (
            <button
              type="button"
              onClick={() => void onForward(item)}
              aria-label={FILE_VIEWER_COPY.forward}
              className="rounded-full p-2 hover:bg-accent"
            >
              <Forward className="size-5" />
            </button>
          )}
          {onDownload && item && (
            <button
              type="button"
              onClick={() => onDownload(item)}
              aria-label={FILE_VIEWER_COPY.download}
              className="rounded-full p-2 hover:bg-accent"
            >
              <Download className="size-5" />
            </button>
          )}
          {onRemove && item && (
            <button
              type="button"
              onClick={() => onRemove(item)}
              aria-label={`${FILE_VIEWER_COPY.remove} ${item.fileName}`}
              className="rounded-full p-2 hover:bg-accent"
            >
              <Trash2 className="size-5" />
            </button>
          )}
        </header>

        <div className="relative min-h-0 flex-1 overflow-hidden">{renderStage()}</div>

        <footer className="flex shrink-0 items-center justify-center gap-3 border-t border-border/60 px-3 py-2 safe-area-inset-bottom">
          {items.length > 1 && (
            <>
              <button
                type="button"
                onClick={goPrevious}
                disabled={!hasPrevious}
                aria-label={FILE_VIEWER_COPY.previous}
                className="rounded-full p-2 disabled:opacity-30 hover:bg-accent"
              >
                <span aria-hidden="true">‹</span>
              </button>
              <span className="text-xs text-muted-foreground">
                {index + 1} {FILE_VIEWER_COPY.of} {items.length}
              </span>
              <button
                type="button"
                onClick={goNext}
                disabled={!hasNext}
                aria-label={FILE_VIEWER_COPY.next}
                className="rounded-full p-2 disabled:opacity-30 hover:bg-accent"
              >
                <span aria-hidden="true">›</span>
              </button>
            </>
          )}
          {kind === 'image' && (
            <div
              className="flex items-center gap-1"
              role="group"
              aria-label={FILE_VIEWER_COPY.zoomIn}
            >
              <button
                type="button"
                onClick={zoomOut}
                disabled={!isZoomed}
                aria-label={FILE_VIEWER_COPY.zoomOut}
                className="rounded-full p-2 hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <Minus className="size-4" />
              </button>
              <button
                type="button"
                onClick={resetZoom}
                disabled={!isZoomed}
                aria-label={FILE_VIEWER_COPY.resetZoom}
                className="rounded-full p-2 hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <RotateCcw className="size-4" />
              </button>
              <button
                type="button"
                onClick={zoomIn}
                aria-label={FILE_VIEWER_COPY.zoomIn}
                className="rounded-full p-2 hover:bg-accent"
              >
                <Plus className="size-4" />
              </button>
            </div>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
