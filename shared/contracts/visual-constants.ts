/** The visual contract's values, apart from its schemas. */

/**
 * A visual the assistant drew in code (ADR-0215).
 *
 * The model writes a small SVG; the page turns it into a raster image at display
 * time. The deployment has no browser, no ffmpeg and no GPU on its Node service,
 * so the conversion belongs to the client that already has a canvas.
 */
export const VISUAL_SVG_MAX_CHARS = 12_000;

export const VISUAL_CAPTION_MAX_CHARS = 160;

/**
 * The motion a still drawing may carry (ADR-0215 amendment, #1776).
 *
 * The model names an element `id` in the SVG it already wrote and declares a
 * few timed keyframes for it. Nothing here is code: every value is a bounded
 * number, so `visual-sanitize.ts` keeps owning the SVG and this contract owns
 * the motion. The origin renders it to MP4; the page still draws the SVG.
 */
export const VISUAL_ANIMATION_MIN_DURATION_MS = 400;

export const VISUAL_ANIMATION_MAX_DURATION_MS = 6_000;

export const VISUAL_ANIMATION_MIN_FPS = 4;

export const VISUAL_ANIMATION_MAX_FPS = 12;

export const VISUAL_ANIMATION_MAX_FRAMES = 72;

export const VISUAL_ANIMATION_MAX_TRACKS = 8;

export const VISUAL_ANIMATION_MAX_KEYFRAMES = 12;

/** The one size every rendered clip is drawn at, so the bound is a constant. */
export const VISUAL_RENDER_WIDTH = 640;

export const VISUAL_RENDER_HEIGHT = 360;

/** A finished clip above this is refused rather than streamed to a phone. */
export const VISUAL_RENDER_MAX_BYTES = 8 * 1024 * 1024;

/** The whole frame-to-MP4 pass is killed at this ceiling. */
export const VISUAL_RENDER_MAX_MS = 30_000;

/** The follow-up line the finished clip arrives under. */
export const VISUAL_CLIP_READY = 'هذه نسخة متحركة من الرسم.';

/** How many frames a clip of this length produces, clamped to the ceiling. */
export function visualAnimationFrames(durationMs: number, fps: number): number {
  const raw = Math.round((durationMs / 1000) * fps);
  return Math.max(1, Math.min(VISUAL_ANIMATION_MAX_FRAMES, raw));
}

/** The largest side a stored drawing may claim, in its own units. */
const VISUAL_MAX_SIDE = 100_000;

/**
 * The box a stored drawing claims, read from the root `<svg>` (#2324).
 *
 * A message page no longer carries `visual_svg`; the row keeps this size so it
 * can reserve the drawing's space before the SVG arrives and the thread does not
 * move when it lands. `width`/`height` win when both are plain pixels, because
 * that is the size the page paints at; a `viewBox` is the fallback, and an SVG
 * with neither claims no box. Units other than `px` are not a size the page can
 * reserve, so they are refused rather than guessed.
 */
export function visualIntrinsicSize(svg: string): { width: number; height: number } | null {
  const root = /^<svg\b[^>]*>/i.exec(svg.trim())?.[0];
  if (!root) return null;

  const attr = (name: string): string | null => {
    const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(root);
    return match?.[1] ?? null;
  };
  const pixels = (value: string | null): number | null => {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value ?? '');
    const parsed = match ? Number(match[1]) : Number.NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  // A side beyond the ceiling is scaled down with the other one, never clipped
  // on its own: a reserved box with the wrong ratio moves the thread too.
  const bounded = (width: number, height: number): { width: number; height: number } => {
    const scale = Math.min(1, VISUAL_MAX_SIDE / Math.max(width, height));
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  };

  const width = pixels(attr('width'));
  const height = pixels(attr('height'));
  if (width !== null && height !== null) return bounded(width, height);

  const box = (attr('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box.length === 4 && box.every(Number.isFinite)) {
    const [, , boxWidth, boxHeight] = box as [number, number, number, number];
    if (boxWidth > 0 && boxHeight > 0) return bounded(boxWidth, boxHeight);
  }

  return null;
}

/** The one sentence the model hears when a visual could not be drawn. */
export const VISUAL_UNAVAILABLE = 'تعذّر عرض الرسم الآن.';
