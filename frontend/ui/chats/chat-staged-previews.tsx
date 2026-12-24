'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { cn } from '@/frontend/shared/cn';
import { getChatStoredFileUrl } from '@/frontend/api/chats';
import { peaksOf } from '@/frontend/state/chats/use-voice-recorder';
import { FILE_VIEWER_INLINE_COPY } from '@/frontend/ui/viewer/file-viewer-inline-copy';
import {
  hasNativeFileViewer,
  tryOpenInNativeViewer,
} from '@/frontend/shared/file-viewer/native-viewer-door';
import { fileViewerKind, type FileViewerItem } from '@/shared/contracts/file-viewer';
import { CHAT_VOICE_NOTE_SAMPLE_RATE } from '@/shared/contracts/chat-constants';
import type { ChatAttachmentInput } from '@/shared/contracts/chat';
import { formatVoiceDuration } from './voice-copy';

/**
 * The viewer owns PDF.js, Highlight.js and the gesture code. A composer must
 * not pay for that on first paint: the chunk is fetched on the first preview
 * tap, the same seam the thread and the assistant panel use (ADR-0246).
 */
const FileViewer = dynamic(
  () => import('@/frontend/ui/viewer/file-viewer').then((module) => module.FileViewer),
  { ssr: false }
);

/**
 * Every staged file is one fixed square, whatever its type. The row never
 * reflows as names and sizes differ: a picture fills the square, a clip carries
 * its first frame, a recording its shape, and a document its extension. 72px is
 * the tile's own box (the `size-[72px]` on the button below), not a minimum, so
 * five fixtures line up with the composer's edges on a phone and on a desktop.
 */
const TILE = 'size-[72px]';

/** The bars a staged clip's shape is drawn with; enough to fill a 72px tile. */
const PREVIEW_BARS = 18;

/** The extension a document tile names, and only when the name carries one. */
const EXTENSION = /\.([A-Za-z0-9]{1,10})$/;

function extensionOf(name: string): string {
  const match = EXTENSION.exec(name.trim());
  return (match?.[1] ?? '').toUpperCase();
}

/**
 * A staged file stays on the device until the message is sent. The object URL
 * belongs to the preview that made it: removing the tile or sending the draft
 * unmounts this component, and the cleanup below returns the blob.
 */
function usePreviewUrl(file: File, enabled: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || typeof URL.createObjectURL !== 'function') return;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(made);
    };
  }, [file, enabled]);

  return url;
}

/**
 * The clip's shape, decoded once from the local bytes. A clip that cannot be
 * decoded still plays in the viewer, so a failed decode only leaves flat bars.
 */
function useAudioPeaks(file: File, enabled: boolean): number[] {
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return;
    let live = true;
    setPeaks([]);
    const context = new AudioContext();
    void file
      .arrayBuffer()
      .then((bytes) => context.decodeAudioData(bytes))
      .then((decoded) => {
        if (live) setPeaks(peaksOf(decoded.getChannelData(0), PREVIEW_BARS));
      })
      .catch(() => undefined)
      .finally(() => void context.close());
    return () => {
      live = false;
    };
  }, [file, enabled]);

  return peaks;
}

/** A WAV's length from its size alone: 24 kHz mono, 16 bits. */
function wavDurationMs(bytes: number): number {
  return (bytes / (CHAT_VOICE_NOTE_SAMPLE_RATE * 2)) * 1_000;
}

/**
 * A tile's drawing, chosen from the viewer's exact allowlist: an SVG named as a
 * picture stays a document and never takes the image path, so the same rule
 * that guards `<img>` guards this square. The glyph is the caller's — the
 * parity-checked control beside this module owns it, so the site and the app
 * cannot draw two different icons for one file.
 */
function TileArt({
  file,
  kind,
  icon,
}: {
  file: File;
  kind: ReturnType<typeof fileViewerKind>;
  icon: ReactNode;
}) {
  const url = usePreviewUrl(file, kind === 'image' || kind === 'video');
  const peaks = useAudioPeaks(file, kind === 'audio');
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const bars = peaks.length > 0 ? peaks : new Array<number>(PREVIEW_BARS).fill(0.15);

  if (kind === 'image' && url) {
    return <img src={url} alt={file.name} className="size-full object-cover" />;
  }

  if (kind === 'video' && url) {
    return (
      <>
        <video
          src={`${url}#t=0.1`}
          aria-label={file.name}
          preload="metadata"
          muted
          playsInline
          onLoadedMetadata={(event) => setVideoDuration(event.currentTarget.duration)}
          className="size-full object-cover"
        />
        <span
          aria-hidden
          className="absolute inset-0 grid place-items-center bg-black/25 text-white"
        >
          <span className="grid size-6 place-items-center rounded-full bg-black/55">{icon}</span>
        </span>
        {videoDuration !== null && Number.isFinite(videoDuration) ? (
          <span
            aria-hidden
            className="font-digits absolute bottom-1 end-1 rounded bg-black/60 px-1 text-[9px] leading-4 text-white"
          >
            {formatVoiceDuration(videoDuration * 1_000)}
          </span>
        ) : null}
      </>
    );
  }

  if (kind === 'audio') {
    return (
      <>
        <span aria-hidden className="absolute inset-x-0 top-1.5 grid place-items-center">
          {icon}
        </span>
        <span
          data-chat-waveform
          aria-hidden
          className="absolute inset-x-1.5 bottom-4 flex h-7 items-end gap-px"
        >
          {bars.map((peak, index) => (
            <span
              key={index}
              className={cn(
                'w-0.5 rounded-full bg-foreground/60',
                peak > 0.75 ? 'h-7' : peak > 0.5 ? 'h-5' : peak > 0.25 ? 'h-3.5' : 'h-2'
              )}
            />
          ))}
        </span>
        <span
          aria-hidden
          className="font-digits absolute inset-x-0 bottom-1 text-center text-[9px] leading-4 text-foreground/80"
        >
          {formatVoiceDuration(wavDurationMs(file.size))}
        </span>
      </>
    );
  }

  const extension = extensionOf(file.name);
  return (
    <>
      <span aria-hidden className="translate-y-[-5px]">
        {icon}
      </span>
      {extension ? (
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-1.5 text-center text-[9px] font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {extension}
        </span>
      ) : null}
    </>
  );
}

/**
 * What a member sees before sending: a fixed square that opens the file in the
 * same reader a sent attachment uses.
 */
export function StagedFilePreview({
  file,
  icon,
  onOpen,
}: {
  file: File;
  icon: ReactNode;
  onOpen: () => void;
}) {
  const kind = fileViewerKind(file.type, file.name);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${file.name}`}
      title={file.name}
      className={cn(
        TILE,
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-muted/40 text-muted-foreground transition-safe hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-primary/40'
      )}
    >
      <TileArt file={file} kind={kind} icon={icon} />
    </button>
  );
}

/**
 * A draft file that only lives in the bucket (restored from another device):
 * the same signing route a sent attachment uses, pinned to its conversation.
 */
function uploadedViewerItem(attachment: ChatAttachmentInput): FileViewerItem {
  return {
    id: `uploaded-${attachment.storagePath}`,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    byteSize: attachment.byteSize,
    ...(attachment.width ? { width: attachment.width } : {}),
    ...(attachment.height ? { height: attachment.height } : {}),
    resolveUrl: () => getChatStoredFileUrl(attachment.storagePath, attachment.fileName),
  };
}

/**
 * The staged gallery in the same reader a sent file uses. A URL is minted only
 * when the viewer asks for one and every URL it made is returned on close —
 * the preview's own URL is owned by `usePreviewUrl` above, not by this cache.
 */
export function StagedFileViewer({
  files,
  uploaded = [],
  index,
  onIndexChange,
  onClose,
  onRemoveAt,
}: {
  files: File[];
  uploaded?: ChatAttachmentInput[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onRemoveAt: (index: number) => void;
}) {
  const created = useRef<string[]>([]);

  useEffect(
    () => () => {
      const urls = created.current;
      created.current = [];
      if (typeof URL.revokeObjectURL === 'function') {
        for (const url of urls) URL.revokeObjectURL(url);
      }
    },
    []
  );

  const items = useMemo<FileViewerItem[]>(
    () => [
      ...files.map((file, at) => ({
        id: `staged-${at}-${file.name}-${file.size}`,
        fileName: file.name,
        mimeType: file.type,
        byteSize: file.size,
        resolveUrl: async () => {
          if (typeof URL.createObjectURL !== 'function') return null;
          const url = URL.createObjectURL(file);
          created.current.push(url);
          return url;
        },
      })),
      ...uploaded.map(uploadedViewerItem),
    ],
    [files, uploaded]
  );

  return (
    <FileViewer
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      items={items}
      index={index}
      onIndexChange={onIndexChange}
      onRemove={(item) => {
        const at = items.findIndex((candidate) => candidate.id === item.id);
        if (at >= 0) onRemoveAt(at);
      }}
    />
  );
}

/**
 * Whether a side of the row hides a tile, from the scroll position alone.
 *
 * Written against `scrollLeft`'s magnitude rather than its sign because the
 * three engines disagree on the sign in RTL: 0 is the inline start in every
 * direction (the right edge in Arabic), so the distance travelled is what tells
 * the two hidden sides apart.
 */
function hiddenSides(element: HTMLElement): { start: boolean; end: boolean } {
  const furthest = element.scrollWidth - element.clientWidth;
  const travelled = Math.abs(element.scrollLeft);
  return { start: travelled > 1, end: furthest > 1 && travelled < furthest - 1 };
}

/**
 * The staged list, loaded only once a member actually stages something. The
 * composer's first paint — including the assistant panel that warms up on
 * other routes — never pays for the waveform or the viewer loader.
 *
 * One row, whatever the width: the tiles keep their 72px and the strip scrolls
 * inside the composer instead of wrapping under it. In Arabic the first file
 * sits at the right edge (the page's own direction), a new pick is appended at
 * the inline end, and the strip carries that tile into view. The fade is drawn
 * only on a side that actually hides a tile, so a short list looks unfaded.
 */
export function StagedAttachmentList({
  files,
  uploaded = [],
  icon,
  uploadedIcon,
  removeIcon,
  removeLabel,
  onRemoveFile,
  onRemoveUploaded,
}: {
  files: File[];
  /**
   * Files already in the bucket — restored from the server's draft, or this
   * device's own uploads. Their bytes are not on this device, so the tile names
   * the file instead of drawing it (#2419).
   */
  uploaded?: ChatAttachmentInput[];
  icon: (file: File) => ReactNode;
  uploadedIcon: (attachment: ChatAttachmentInput) => ReactNode;
  removeIcon: ReactNode;
  removeLabel: (name: string) => string;
  onRemoveFile: (index: number) => void;
  onRemoveUploaded?: (index: number) => void;
}) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const stripRef = useRef<HTMLUListElement | null>(null);
  const [hidden, setHidden] = useState({ start: false, end: false });
  const total = files.length + uploaded.length;
  const count = useRef(total);

  const measure = useCallback(() => {
    const element = stripRef.current;
    if (element) setHidden(hiddenSides(element));
  }, []);

  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure, total]);

  // A vertical wheel over the row moves it sideways, so a plain mouse can see
  // the tiles a phone reaches by swiping. The listener is native and
  // non-passive: React's own wheel handler cannot cancel the page's scroll.
  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (element.scrollWidth <= element.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const rtl = getComputedStyle(element).direction === 'rtl';
      element.scrollLeft += (rtl ? -1 : 1) * event.deltaY;
      event.preventDefault();
    };
    const onScroll = () => measure();
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('scroll', onScroll);
    };
  }, [measure]);

  // Appends land at the inline end; bring the new tile into the row's view
  // without moving the page itself.
  useEffect(() => {
    const previous = count.current;
    count.current = total;
    if (total <= previous) return;
    const tile = stripRef.current?.lastElementChild as HTMLElement | null;
    if (tile && typeof tile.scrollIntoView === 'function') {
      tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }, [total]);

  async function openStagedAt(index: number) {
    if (!hasNativeFileViewer()) {
      setViewerIndex(index);
      return;
    }
    const temporary: string[] = [];
    const item: FileViewerItem =
      index < files.length
        ? (() => {
            const file = files[index]!;
            return {
              id: `staged-${index}-${file.name}-${file.size}`,
              fileName: file.name,
              mimeType: file.type,
              byteSize: file.size,
              resolveUrl: async () => {
                if (typeof URL.createObjectURL !== 'function') return null;
                const url = URL.createObjectURL(file);
                temporary.push(url);
                return url;
              },
            };
          })()
        : uploadedViewerItem(uploaded[index - files.length]!);
    let opened: boolean;
    try {
      opened = await tryOpenInNativeViewer(item);
    } catch {
      opened = false;
    } finally {
      if (typeof URL.revokeObjectURL === 'function') {
        for (const url of temporary) URL.revokeObjectURL(url);
      }
    }
    if (!opened) setViewerIndex(index);
  }

  function removeAt(index: number) {
    const total = files.length + uploaded.length;
    if (index < files.length) onRemoveFile(index);
    else onRemoveUploaded?.(index - files.length);
    if (viewerIndex === null) return;
    if (total <= 1) setViewerIndex(null);
    else if (index < viewerIndex) setViewerIndex(viewerIndex - 1);
    else if (index === viewerIndex) setViewerIndex(Math.min(viewerIndex, total - 2));
  }

  return (
    <>
      <ul
        ref={stripRef}
        data-hidden-start={hidden.start ? 'true' : 'false'}
        data-hidden-end={hidden.end ? 'true' : 'false'}
        className="chat-staged-strip scrollbar-none flex flex-nowrap items-start gap-1.5 overflow-x-auto overflow-y-hidden"
      >
        {files.map((file, index) => (
          <li key={`${file.name}-${index}`} className="relative shrink-0">
            <StagedFilePreview
              file={file}
              icon={icon(file)}
              onOpen={() => void openStagedAt(index)}
            />
            <button
              type="button"
              onClick={() => removeAt(index)}
              aria-label={removeLabel(file.name)}
              className="absolute top-0.5 start-0.5 z-10 grid size-5 place-items-center rounded-full bg-background/95 text-foreground/70 shadow-sm ring-1 ring-border/60 transition-safe hover:text-destructive focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {removeIcon}
            </button>
          </li>
        ))}
        {uploaded.map((attachment, index) => {
          const extension = extensionOf(attachment.fileName);
          return (
            <li key={attachment.storagePath} className="relative shrink-0">
              <button
                type="button"
                onClick={() => void openStagedAt(files.length + index)}
                aria-label={`${FILE_VIEWER_INLINE_COPY.open} ${attachment.fileName}`}
                title={attachment.fileName}
                className={cn(
                  TILE,
                  'relative flex items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-muted/40 text-muted-foreground transition-safe hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-primary/40'
                )}
              >
                <span aria-hidden className="translate-y-[-5px]">
                  {uploadedIcon(attachment)}
                </span>
                {extension ? (
                  <span
                    aria-hidden
                    className="absolute inset-x-0 bottom-1.5 text-center text-[9px] font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    {extension}
                  </span>
                ) : null}
              </button>
              {onRemoveUploaded ? (
                <button
                  type="button"
                  onClick={() => removeAt(files.length + index)}
                  aria-label={removeLabel(attachment.fileName)}
                  className="absolute top-0.5 start-0.5 z-10 grid size-5 place-items-center rounded-full bg-background/95 text-foreground/70 shadow-sm ring-1 ring-border/60 transition-safe hover:text-destructive focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  {removeIcon}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {viewerIndex !== null && viewerIndex < files.length + uploaded.length && (
        <StagedFileViewer
          files={files}
          uploaded={uploaded}
          index={viewerIndex}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          onRemoveAt={removeAt}
        />
      )}
    </>
  );
}
