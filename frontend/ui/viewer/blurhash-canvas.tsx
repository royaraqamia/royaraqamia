'use client';

import { useEffect, useRef } from 'react';

import { decodeBlurhash } from '@/frontend/shared/blurhash';

const BLURHASH_EDGE = 32;

/**
 * Draws a decoded blurhash into a tiny canvas; CSS stretches it over the
 * picture's box until the real bytes arrive. A browser without a 2D context
 * (or an invalid hash) simply leaves the neutral placeholder behind it.
 */
export function BlurhashCanvas({ hash, className }: { hash: string; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pixels = decodeBlurhash(hash, BLURHASH_EDGE, BLURHASH_EDGE);
    if (!pixels) return;
    let context: CanvasRenderingContext2D | null;
    try {
      context = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!context) return;
    try {
      context.putImageData(new ImageData(pixels, BLURHASH_EDGE, BLURHASH_EDGE), 0, 0);
    } catch {
      // A context that refuses ImageData leaves the neutral backdrop.
    }
  }, [hash]);

  return (
    <canvas
      ref={canvasRef}
      width={BLURHASH_EDGE}
      height={BLURHASH_EDGE}
      aria-hidden="true"
      className={className}
    />
  );
}
