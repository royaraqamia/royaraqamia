/**
 * The arithmetic behind the viewer's gestures, kept out of the hook so a pinch,
 * a fling and their bounds can be pinned without a DOM.
 *
 * One model runs through all of it: the picture is drawn at its fitted size and
 * moved by `translate(x, y) scale(s)` about its own centre. A point on the stage
 * is measured from the stage centre, so "keep the pixel under the fingers"
 * is `t' = p - (p - t) * (s' / s)` and needs no knowledge of the image's box.
 */

export interface ViewerZoom {
  scale: number;
  x: number;
  y: number;
}

export interface ViewerPoint {
  x: number;
  y: number;
}

export interface ViewerSize {
  width: number;
  height: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 5;
export const DOUBLE_TAP_SCALE = 2.5;
/** A horizontal drag at 1x becomes a page change past this distance. */
export const SWIPE_PX = 50;
/** A downward drag becomes a dismissal past this distance, or this speed. */
export const DISMISS_PX = 120;
export const DISMISS_VELOCITY = 0.55; // px per ms

export const INITIAL_ZOOM: ViewerZoom = { scale: MIN_SCALE, x: 0, y: 0 };

/** How far past a limit a finger may pull before the rest is eaten. */
const PAN_RUBBER = 0.35;
/** The same, for a pinch beyond the scale range. */
const SCALE_RUBBER = 0.25;
/** A pinch below 1x stops shrinking here, however far the fingers close. */
const MIN_OVERSHOOT = 0.4;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function distance(a: ViewerPoint, b: ViewerPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: ViewerPoint, b: ViewerPoint): ViewerPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * The furthest the picture can travel before an edge shows, per axis. At 1x a
 * fitted picture has no room on either axis; as it grows, the extra half is the
 * travel. Zero for a fit means a pan at 1x can never move the picture.
 */
export function translationBounds(
  scale: number,
  content: ViewerSize,
  viewport: ViewerSize
): ViewerPoint {
  return {
    x: Math.max(0, (content.width * scale - viewport.width) / 2),
    y: Math.max(0, (content.height * scale - viewport.height) / 2),
  };
}

/** Keep a translation inside the room the picture has. */
export function clampTranslation(zoom: ViewerZoom, bounds: ViewerPoint): ViewerZoom {
  // A clamped edge is +0: `translate3d(-0px, ...)` is noise the style string
  // does not need, and it makes an exact comparison read as a miss.
  const x = clamp(zoom.x, -bounds.x, bounds.x);
  const y = clamp(zoom.y, -bounds.y, bounds.y);
  return {
    ...zoom,
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y,
  };
}

/** A pull past a limit that still moves, damped, and springs back on release. */
export function rubber(value: number, limit: number): number {
  if (value > limit) return limit + (value - limit) * PAN_RUBBER;
  if (value < -limit) return -limit + (value + limit) * PAN_RUBBER;
  return value;
}

/** The scale a pinch is allowed to show beyond its limits, damped the same way. */
export function rubberScale(scale: number): number {
  if (scale > MAX_SCALE) return MAX_SCALE + (scale - MAX_SCALE) * SCALE_RUBBER;
  if (scale < MIN_SCALE) {
    return Math.max(MIN_OVERSHOOT, MIN_SCALE - (MIN_SCALE - scale) * SCALE_RUBBER);
  }
  return scale;
}

/**
 * Scale about a stage point while keeping the pixel under it fixed. Used by the
 * zoom buttons, a double tap and a trackpad pinch, where the point is the one
 * the hand aimed at rather than a moving midpoint.
 */
export function zoomAround(zoom: ViewerZoom, point: ViewerPoint, nextScale: number): ViewerZoom {
  const ratio = nextScale / zoom.scale;
  return {
    scale: nextScale,
    x: point.x - (point.x - zoom.x) * ratio,
    y: point.y - (point.y - zoom.y) * ratio,
  };
}

/**
 * The two-finger move: the content point that sat under the midpoint when the
 * pinch began rides the midpoint as it travels, so the picture is dragged and
 * scaled by the same gesture instead of scaling about a fixed centre.
 */
export function pinchTo(
  origin: ViewerPoint,
  start: ViewerZoom,
  point: ViewerPoint,
  nextScale: number
): ViewerZoom {
  return {
    scale: nextScale,
    x: point.x - ((origin.x - start.x) / start.scale) * nextScale,
    y: point.y - ((origin.y - start.y) / start.scale) * nextScale,
  };
}
