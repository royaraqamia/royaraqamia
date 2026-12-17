'use client';

import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';

import { cn } from '@/frontend/shared/cn';
import { BoundedImage } from './bounded-image';

/**
 * The avatar cache rides a lazy chunk: an avatar's bytes are kept after the
 * image has loaded (or read after it fails), so the route that draws an avatar
 * does not carry the cache machinery on first paint. The chunk is part of the
 * bundle on the app target, and falls back to the fallback image when it fails.
 */
function rememberAvatar(source: string, url: string): void {
  void import('@/frontend/shared/avatar-cache')
    .then((module) => module.rememberAvatar(source, url))
    .catch(() => undefined);
}

function readCachedAvatar(source: string): Promise<Blob | null> {
  return import('@/frontend/shared/avatar-cache')
    .then((module) => module.readCachedAvatar(source))
    .catch(() => null);
}

/**
 * One member avatar image with an offline copy and a visible fallback.
 *
 * It paints from the same optimized URL as `BoundedImage`, keeps the bytes in
 * the bounded device avatar cache after a successful load, and swaps to that
 * cached copy when the network image fails. The fallback (initial, icon or
 * glyph) is always rendered underneath, so a failed image is never a broken
 * image box — online first paint and offline both keep the identity mark.
 */
export function AvatarImage({
  src,
  alt,
  fallback,
  width = 96,
  height = 96,
  sizes,
  className,
  unoptimized = false,
}: {
  src: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  width?: number;
  height?: number;
  sizes?: string;
  /** Positioning and shape of the image over the fallback. */
  className?: string;
  unoptimized?: boolean;
}) {
  const source = src?.trim() ?? '';
  const holderRef = useRef<HTMLSpanElement>(null);
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const [cached, setCached] = useState<{ source: string; url: string } | null>(null);
  const failed = source !== '' && failedSource === source;
  const cachedUrl = cached?.source === source ? cached.url : null;

  // A source that completed before hydration attached `onLoad` still gets its
  // bytes kept for the next offline open.
  useEffect(() => {
    if (!source || failed) return;
    const image = holderRef.current?.querySelector('img');
    if (image?.complete && image.naturalWidth > 0) {
      void rememberAvatar(source, image.currentSrc || image.src);
    }
  }, [source, failed]);

  // A failed network image falls back to the last device copy, when there is one.
  useEffect(() => {
    if (!failed || !source) return;
    let live = true;
    void readCachedAvatar(source).then((blob) => {
      if (!live || !blob) return;
      const url = URL.createObjectURL(blob);
      if (live) setCached({ source, url });
    });
    return () => {
      live = false;
    };
  }, [failed, source]);

  // A source change drops the previous cached copy; its effect cleanup revokes
  // the object URL it held.
  useEffect(() => {
    setCached(null);
  }, [source]);

  // Revoke the object URL when the cached copy is replaced or the node leaves.
  useEffect(() => {
    return () => {
      if (cached) URL.revokeObjectURL(cached.url);
    };
  }, [cached]);

  function rememberLoaded(event: SyntheticEvent<HTMLImageElement>): void {
    const image = event.currentTarget;
    if (source) void rememberAvatar(source, image.currentSrc || image.src);
  }

  const imageClass = cn('absolute inset-0 size-full', className);

  return (
    <>
      {fallback}
      <span ref={holderRef} className="contents">
        {source && !failed ? (
          <BoundedImage
            src={source}
            alt={alt}
            width={width}
            height={height}
            sizes={sizes}
            unoptimized={unoptimized}
            className={imageClass}
            onLoad={rememberLoaded}
            onError={() => setFailedSource(source)}
          />
        ) : cachedUrl ? (
          <img
            src={cachedUrl}
            alt={alt}
            width={width}
            height={height}
            className={imageClass}
            draggable={false}
          />
        ) : null}
      </span>
    </>
  );
}
