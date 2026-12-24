'use client';

import { useEffect, useState, type RefCallback, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';
import { BlurhashCanvas } from '../blurhash-canvas';

/**
 * The URLs this session has already painted. Re-opening a picture the thread
 * already drew must not flash a spinner over the same bytes: the browser has
 * them decoded, so the viewer starts in the painted state instead of waiting
 * for an onLoad event that fires a frame later. Bounded so a long session
 * cannot pin every signed URL it ever saw.
 */
const REMEMBERED_IMAGES_MAX = 80;
const rememberedImages = new Set<string>();

export function isImageRemembered(url: string): boolean {
  return rememberedImages.has(url);
}

export function rememberLoadedImage(url: string): void {
  rememberedImages.delete(url);
  rememberedImages.add(url);
  if (rememberedImages.size <= REMEMBERED_IMAGES_MAX) return;
  const oldest = rememberedImages.values().next().value;
  if (oldest !== undefined) rememberedImages.delete(oldest);
}

export function resetRememberedImages(): void {
  rememberedImages.clear();
}

/**
 * A picture opened from a chat, drawn at its natural size inside the stage,
 * with the progressive state a big-brand photo viewer shows: a blurhash or
 * dimension-sized neutral placeholder behind the image, a visible loading
 * state until the bytes decode, and a cross-fade into the real picture.
 *
 * The signed URL is only ever given to an `<img>`, never to a document frame:
 * the file's declared type decides nothing here (issue #1852).
 *
 * `touch-none` hands every finger on the stage to the gesture hook. The slight
 * loss of the browser's own pinch is the point: the picture is zoomed by the
 * viewer, not the page, so the header and the footer stay where they are.
 */
export function ViewerImage({
  url,
  name,
  blurhash,
  width,
  height,
  isZoomed,
  stageRef,
  imageRef,
  onError,
}: {
  url: string;
  name: string;
  blurhash?: string | null;
  width?: number | null;
  height?: number | null;
  isZoomed: boolean;
  stageRef: RefCallback<HTMLDivElement>;
  imageRef: RefObject<HTMLImageElement | null>;
  onError?: () => void;
}) {
  const [loaded, setLoaded] = useState(() => isImageRemembered(url));

  useEffect(() => {
    setLoaded(isImageRemembered(url));
  }, [url]);

  return (
    <div
      ref={stageRef}
      className="relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden bg-black/40"
    >
      {!loaded ? (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
          aria-hidden="true"
        >
          {blurhash ? (
            <BlurhashCanvas
              hash={blurhash}
              className="h-full w-full scale-110 object-cover opacity-75"
            />
          ) : width && height ? (
            <div
              className="rounded-lg bg-muted/30"
              style={{ width: 'min(100%, 30rem)', aspectRatio: `${width} / ${height}` }}
            />
          ) : (
            <div className="h-full w-full bg-muted/25" />
          )}
        </div>
      ) : null}

      {!loaded ? (
        <div
          role="status"
          aria-label={FILE_VIEWER_COPY.imageLoading}
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white">
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            {FILE_VIEWER_COPY.loading}
          </span>
          <span
            role="progressbar"
            aria-label={FILE_VIEWER_COPY.imageLoading}
            className="h-1 w-28 overflow-hidden rounded-full bg-white/25"
          >
            <span className="block h-full w-1/2 animate-pulse rounded-full bg-white/80 motion-reduce:animate-none" />
          </span>
        </div>
      ) : null}

      {/* The transform is the one thing layout tokens cannot express: a pinch
          is a continuous value, not a named step. The hook writes it straight
          to this node so a 60 Hz gesture never re-renders the dialog. */}
      <img
        ref={imageRef}
        src={url}
        alt={name}
        draggable={false}
        decoding="async"
        fetchPriority="high"
        width={width ?? undefined}
        height={height ?? undefined}
        onLoad={() => {
          rememberLoadedImage(url);
          setLoaded(true);
        }}
        onError={onError}
        className={`relative max-h-full max-w-full select-none object-contain transition-opacity duration-200 motion-reduce:transition-none ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${isZoomed ? 'cursor-grab active:cursor-grabbing' : ''}`}
      />
    </div>
  );
}
