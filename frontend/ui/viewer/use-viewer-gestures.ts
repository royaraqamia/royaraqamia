'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  DISMISS_PX,
  DISMISS_VELOCITY,
  DOUBLE_TAP_SCALE,
  INITIAL_ZOOM,
  MAX_SCALE,
  MIN_SCALE,
  SWIPE_PX,
  clamp,
  clampTranslation,
  distance,
  pinchTo,
  rubber,
  rubberScale,
  translationBounds,
  zoomAround,
  type ViewerPoint,
  type ViewerSize,
  type ViewerZoom,
} from './gesture-math';

export type { ViewerZoom } from './gesture-math';

/**
 * Pinch, pan, double-tap zoom, swipe navigation and swipe-down dismissal for the
 * viewer's stage, with the glide a native photo viewer has: the picture follows
 * the fingers pixel for pixel, resists past its edges and springs back, and
 * keeps travelling for a moment after a flick.
 *
 * The transform is written straight to the `<img>` rather than through React
 * state. A gesture is 60 writes a second; routing them through a re-render would
 * repaint the dialog's header and footer with every frame, and only `isZoomed`
 * (a boolean that flips once) needs React to know anything at all.
 *
 * The listeners are native and non-passive: React puts `touchmove` and `wheel`
 * on the passive path at the root, where `preventDefault` does nothing, and the
 * browser would keep its own pinch and scroll alive underneath the gesture.
 */

const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;
/** A drag is one axis or the other; this is how much it must favour its own. */
const AXIS_RATIO = 1.6;
const WHEEL_SETTLE_MS = 160;
const SETTLE_MS = 220;
const FLING_FRICTION = 0.94;
const FLING_MIN = 0.08; // px per frame
const VELOCITY_SMOOTHING = 0.3;
const MAX_VELOCITY = 60; // px per frame, so a jumpy sample cannot launch the picture
const TOUCH_DOUBLE_CLICK_MS = 700;

interface SingleGesture {
  x: number;
  y: number;
  time: number;
  baseX: number;
  baseY: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  vx: number; // px per ms
  vy: number; // px per ms
  axis: 'none' | 'x' | 'y';
}

interface PinchGesture {
  /** The content point under the midpoint when the pinch began. */
  origin: ViewerPoint;
  start: ViewerZoom;
  span: number;
}

interface Engine {
  zoomBy: (factor: number) => void;
  reset: () => void;
  cancel: () => void;
}

export function useViewerGestures({
  itemKey,
  onNext,
  onPrevious,
  onDismiss,
  gesturesEnabled = true,
}: {
  itemKey: string | null;
  onNext: () => void;
  onPrevious: () => void;
  onDismiss: () => void;
  gesturesEnabled?: boolean;
}) {
  const [isZoomed, setIsZoomed] = useState(false);
  /**
   * A callback ref, held in state: the stage mounts only once the picture's URL
   * resolves, after the first image render, so an effect keyed on a plain ref
   * would run while the node was still null and never attach. The state change
   * re-runs the listener effect when the node appears.
   */
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const stageRef = useCallback((node: HTMLDivElement | null) => setStage(node), []);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const view = useRef<ViewerZoom>({ ...INITIAL_ZOOM });
  const zoomed = useRef(false);
  const frame = useRef<number | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gesture = useRef<SingleGesture | null>(null);
  const pinch = useRef<PinchGesture | null>(null);
  const lastTap = useRef(0);
  const lastTouchAt = useRef(0);
  const engineRef = useRef<Engine | null>(null);
  const cancelRef = useRef<() => void>(() => {});
  const handlers = useRef({ onNext, onPrevious, onDismiss });
  handlers.current = { onNext, onPrevious, onDismiss };

  const renderNow = useCallback(() => {
    const image = imageRef.current;
    if (!image) return;
    const { scale, x, y } = view.current;
    image.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    const zoomedNow = scale > MIN_SCALE + 0.001;
    image.style.willChange = zoomedNow ? 'transform' : '';
    if (zoomedNow !== zoomed.current) {
      zoomed.current = zoomedNow;
      setIsZoomed(zoomedNow);
    }
  }, []);

  // A new attachment starts at 1x, whatever the previous one was left at.
  useEffect(() => {
    cancelRef.current();
    view.current = { ...INITIAL_ZOOM };
    zoomed.current = false;
    setIsZoomed(false);
    gesture.current = null;
    pinch.current = null;
    lastTap.current = 0;
    const image = imageRef.current;
    if (image) {
      image.style.transform = '';
      image.style.opacity = '';
      image.style.willChange = '';
    }
  }, [itemKey]);

  // Touch, wheel and mouse live on the stage itself; `touch-action: none` in the
  // renderer is what lets the browser hand every finger to this hook.
  useEffect(() => {
    if (!stage || !gesturesEnabled) return;

    const viewportSize = (): ViewerSize => ({
      width: stage.clientWidth,
      height: stage.clientHeight,
    });
    const contentSize = (): ViewerSize => ({
      width: imageRef.current?.offsetWidth ?? 0,
      height: imageRef.current?.offsetHeight ?? 0,
    });
    const relative = (clientX: number, clientY: number): ViewerPoint => {
      const rect = stage.getBoundingClientRect();
      return {
        x: clientX - (rect.left + rect.width / 2),
        y: clientY - (rect.top + rect.height / 2),
      };
    };
    const touchPoint = (touch: Touch): ViewerPoint => ({ x: touch.clientX, y: touch.clientY });
    const reducedMotion = () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const stopFrame = () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
    };
    const stopSettle = () => {
      if (settleTimer.current !== null) {
        clearTimeout(settleTimer.current);
        settleTimer.current = null;
      }
    };

    const animateTo = (target: ViewerZoom, duration = SETTLE_MS) => {
      stopFrame();
      stopSettle();
      const image = imageRef.current;
      if (image) image.style.opacity = '';
      if (reducedMotion()) {
        view.current = { ...target };
        renderNow();
        return;
      }
      const from = { ...view.current };
      const started = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - started) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        view.current = {
          scale: from.scale + (target.scale - from.scale) * eased,
          x: from.x + (target.x - from.x) * eased,
          y: from.y + (target.y - from.y) * eased,
        };
        renderNow();
        frame.current = t < 1 ? requestAnimationFrame(step) : null;
      };
      frame.current = requestAnimationFrame(step);
    };

    const settle = () => {
      stopSettle();
      const scale = clamp(view.current.scale, MIN_SCALE, MAX_SCALE);
      const bounds = translationBounds(scale, contentSize(), viewportSize());
      const target = clampTranslation({ ...view.current, scale }, bounds);
      const moved =
        Math.abs(target.scale - view.current.scale) > 0.001 ||
        Math.abs(target.x - view.current.x) > 0.5 ||
        Math.abs(target.y - view.current.y) > 0.5;
      if (!moved) {
        view.current = target;
        renderNow();
        return;
      }
      animateTo(target);
    };

    const fling = (vx: number, vy: number) => {
      if (Math.abs(vx) < FLING_MIN && Math.abs(vy) < FLING_MIN) {
        settle();
        return;
      }
      stopFrame();
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(2, (now - last) / 16.667);
        last = now;
        const bounds = translationBounds(view.current.scale, contentSize(), viewportSize());
        let x = view.current.x + vx * dt;
        let y = view.current.y + vy * dt;
        if (x > bounds.x) {
          x = bounds.x;
          vx = 0;
        } else if (x < -bounds.x) {
          x = -bounds.x;
          vx = 0;
        }
        if (y > bounds.y) {
          y = bounds.y;
          vy = 0;
        } else if (y < -bounds.y) {
          y = -bounds.y;
          vy = 0;
        }
        vx *= Math.pow(FLING_FRICTION, dt);
        vy *= Math.pow(FLING_FRICTION, dt);
        view.current = { ...view.current, x, y };
        renderNow();
        if (Math.abs(vx) < FLING_MIN && Math.abs(vy) < FLING_MIN) {
          frame.current = null;
          settle();
          return;
        }
        frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    };

    const dismiss = (velocity: number) => {
      stopFrame();
      stopSettle();
      const image = imageRef.current;
      const from = { ...view.current };
      const travel = Math.max(320, stage.clientHeight + (image?.offsetHeight ?? 0));
      const duration = velocity > 1 ? 160 : 220;
      if (image && !reducedMotion()) {
        const started = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - started) / duration);
          const eased = t * t;
          view.current = {
            scale: from.scale + (0.72 - from.scale) * eased,
            x: from.x,
            y: from.y + (travel - from.y) * eased,
          };
          renderNow();
          image.style.opacity = String(1 - t);
          frame.current = t < 1 ? requestAnimationFrame(step) : null;
        };
        frame.current = requestAnimationFrame(step);
      }
      // The dialog fades out on its own; the picture rides the same fade away
      // instead of snapping back under the finger that threw it.
      handlers.current.onDismiss();
    };

    const zoomBy = (factor: number) => {
      const scale = clamp(view.current.scale * factor, MIN_SCALE, MAX_SCALE);
      const around = zoomAround(view.current, { x: 0, y: 0 }, scale);
      animateTo(clampTranslation(around, translationBounds(scale, contentSize(), viewportSize())));
    };

    const reset = () => animateTo({ ...INITIAL_ZOOM });

    const toggleZoom = (point: ViewerPoint) => {
      if (view.current.scale > MIN_SCALE + 0.001) {
        animateTo({ ...INITIAL_ZOOM });
        return;
      }
      const scale = DOUBLE_TAP_SCALE;
      const around = zoomAround(view.current, point, scale);
      animateTo(clampTranslation(around, translationBounds(scale, contentSize(), viewportSize())));
    };

    const beginSingle = (touch: Touch) => {
      const now = performance.now();
      gesture.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        baseX: view.current.x,
        baseY: view.current.y,
        lastX: touch.clientX,
        lastY: touch.clientY,
        lastTime: now,
        vx: 0,
        vy: 0,
        axis: 'none',
      };
    };

    const sampleVelocity = (current: SingleGesture, touch: Touch) => {
      const now = performance.now();
      const dt = now - current.lastTime;
      if (dt > 0) {
        const instantX = (touch.clientX - current.lastX) / dt;
        const instantY = (touch.clientY - current.lastY) / dt;
        current.vx = current.vx * (1 - VELOCITY_SMOOTHING) + instantX * VELOCITY_SMOOTHING;
        current.vy = current.vy * (1 - VELOCITY_SMOOTHING) + instantY * VELOCITY_SMOOTHING;
      }
      current.lastX = touch.clientX;
      current.lastY = touch.clientY;
      current.lastTime = now;
    };

    const onTouchStart = (event: TouchEvent) => {
      lastTouchAt.current = Date.now();
      stopFrame();
      stopSettle();
      if (event.touches.length === 2) {
        const a = event.touches[0]!;
        const b = event.touches[1]!;
        gesture.current = null;
        lastTap.current = 0;
        pinch.current = {
          origin: relative((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
          start: { ...view.current },
          span: Math.max(1, distance(touchPoint(a), touchPoint(b))),
        };
        return;
      }
      if (event.touches.length === 1) {
        pinch.current = null;
        beginSingle(event.touches[0]!);
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length === 2 && pinch.current) {
        event.preventDefault();
        const a = event.touches[0]!;
        const b = event.touches[1]!;
        const moving = {
          x: (a.clientX + b.clientX) / 2,
          y: (a.clientY + b.clientY) / 2,
        };
        const raw =
          pinch.current.start.scale *
          (Math.max(1, distance(touchPoint(a), touchPoint(b))) / pinch.current.span);
        view.current = pinchTo(
          pinch.current.origin,
          pinch.current.start,
          relative(moving.x, moving.y),
          rubberScale(raw)
        );
        renderNow();
        return;
      }

      const current = gesture.current;
      const touch = event.touches[0];
      if (!current || !touch) return;
      const dx = touch.clientX - current.x;
      const dy = touch.clientY - current.y;
      const zoomedNow = view.current.scale > MIN_SCALE + 0.001;

      if (current.axis === 'none') {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
          sampleVelocity(current, touch);
          return;
        }
        current.axis =
          Math.abs(dx) > Math.abs(dy) * AXIS_RATIO
            ? 'x'
            : Math.abs(dy) > Math.abs(dx) * AXIS_RATIO
              ? 'y'
              : Math.abs(dx) > Math.abs(dy)
                ? 'x'
                : 'y';
      }

      if (zoomedNow) {
        event.preventDefault();
        const bounds = translationBounds(view.current.scale, contentSize(), viewportSize());
        view.current = {
          ...view.current,
          x: rubber(current.baseX + dx, bounds.x),
          y: rubber(current.baseY + dy, bounds.y),
        };
        renderNow();
        sampleVelocity(current, touch);
        return;
      }

      if (current.axis === 'y' && dy > 0) {
        // The picture follows the finger down, shrinks and fades a little: the
        // same "let go to put it away" a photo viewer has on a phone.
        event.preventDefault();
        view.current = {
          scale: Math.max(0.78, 1 - dy / 1600),
          x: 0,
          y: dy,
        };
        renderNow();
        if (imageRef.current) {
          imageRef.current.style.opacity = String(Math.max(0.35, 1 - dy / 500));
        }
      }
      sampleVelocity(current, touch);
    };

    const onTouchEnd = (event: TouchEvent) => {
      lastTouchAt.current = Date.now();
      const touch = event.changedTouches[0];
      if (!touch) return;

      if (pinch.current) {
        const remaining = event.touches?.length ?? 0;
        if (remaining >= 2) return;
        pinch.current = null;
        if (remaining === 1) {
          // One finger stayed down: keep panning from where the pinch ended.
          const scale = clamp(view.current.scale, MIN_SCALE, MAX_SCALE);
          const bounds = translationBounds(scale, contentSize(), viewportSize());
          view.current = clampTranslation({ ...view.current, scale }, bounds);
          renderNow();
          beginSingle(event.touches[0]!);
          return;
        }
        settle();
        return;
      }

      const current = gesture.current;
      gesture.current = null;
      if (!current) return;

      const dx = touch.clientX - current.x;
      const dy = touch.clientY - current.y;
      const elapsed = Date.now() - current.time;
      const zoomedNow = view.current.scale > MIN_SCALE + 0.001;
      const still = Math.hypot(dx, dy) < TAP_SLOP;
      // A flick can end without a move event to have picked an axis; the end
      // point itself is enough to know which way the finger went.
      const axis =
        current.axis === 'none' ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : current.axis;

      if (still && elapsed < DOUBLE_TAP_MS) {
        const now = Date.now();
        if (now - lastTap.current < DOUBLE_TAP_MS && now - lastTap.current > 40) {
          lastTap.current = 0;
          toggleZoom(relative(touch.clientX, touch.clientY));
          return;
        }
        lastTap.current = now;
      }

      if (zoomedNow) {
        const stale = performance.now() - current.lastTime > 90;
        const vx = stale ? 0 : clamp(current.vx * 16.667, -MAX_VELOCITY, MAX_VELOCITY);
        const vy = stale ? 0 : clamp(current.vy * 16.667, -MAX_VELOCITY, MAX_VELOCITY);
        fling(vx, vy);
        return;
      }

      if (axis === 'y' && (dy > DISMISS_PX || (dy > 24 && current.vy > DISMISS_VELOCITY))) {
        dismiss(current.vy);
        return;
      }

      if (axis === 'x' && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * AXIS_RATIO) {
        if (dx < 0) handlers.current.onNext();
        else handlers.current.onPrevious();
        settle();
        return;
      }

      settle();
    };

    const onTouchCancel = () => {
      gesture.current = null;
      pinch.current = null;
      settle();
    };

    const onDoubleClick = (event: MouseEvent) => {
      if (Date.now() - lastTouchAt.current < TOUCH_DOUBLE_CLICK_MS) return;
      event.preventDefault();
      toggleZoom(relative(event.clientX, event.clientY));
    };

    let dragging: { x: number; y: number; baseX: number; baseY: number } | null = null;

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || view.current.scale <= MIN_SCALE + 0.001) return;
      stopFrame();
      stopSettle();
      dragging = {
        x: event.clientX,
        y: event.clientY,
        baseX: view.current.x,
        baseY: view.current.y,
      };
      event.preventDefault();
    };

    const onMouseMove = (event: MouseEvent) => {
      if (!dragging) return;
      const bounds = translationBounds(view.current.scale, contentSize(), viewportSize());
      view.current = {
        ...view.current,
        x: rubber(dragging.baseX + event.clientX - dragging.x, bounds.x),
        y: rubber(dragging.baseY + event.clientY - dragging.y, bounds.y),
      };
      renderNow();
    };

    const onMouseUp = () => {
      if (!dragging) return;
      dragging = null;
      settle();
    };

    const onWheel = (event: WheelEvent) => {
      const zoomedNow = view.current.scale > MIN_SCALE + 0.001;
      if (!event.ctrlKey && !event.metaKey && !zoomedNow) return;
      event.preventDefault();
      stopFrame();
      if (event.ctrlKey || event.metaKey) {
        // A trackpad pinch reaches the page as ctrl+wheel; the picture zooms
        // under the pointer instead of the whole document.
        const point = relative(event.clientX, event.clientY);
        const scale = clamp(
          view.current.scale * Math.exp(-event.deltaY * 0.004),
          MIN_SCALE,
          MAX_SCALE
        );
        view.current = clampTranslation(
          zoomAround(view.current, point, scale),
          translationBounds(scale, contentSize(), viewportSize())
        );
      } else {
        const bounds = translationBounds(view.current.scale, contentSize(), viewportSize());
        view.current = {
          ...view.current,
          x: rubber(view.current.x - event.deltaX, bounds.x),
          y: rubber(view.current.y - event.deltaY, bounds.y),
        };
      }
      renderNow();
      stopSettle();
      settleTimer.current = setTimeout(settle, WHEEL_SETTLE_MS);
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd);
    stage.addEventListener('touchcancel', onTouchCancel);
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('dblclick', onDoubleClick);
    stage.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    const cancel = () => {
      stopFrame();
      stopSettle();
      dragging = null;
    };
    cancelRef.current = cancel;
    engineRef.current = { zoomBy, reset, cancel };

    return () => {
      cancel();
      cancelRef.current = () => {};
      engineRef.current = null;
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchCancel);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('dblclick', onDoubleClick);
      stage.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [stage, gesturesEnabled, renderNow]);

  const zoomIn = useCallback(() => engineRef.current?.zoomBy(1.5), []);
  const zoomOut = useCallback(() => engineRef.current?.zoomBy(1 / 1.5), []);
  const resetZoom = useCallback(() => engineRef.current?.reset(), []);

  return { stageRef, imageRef, isZoomed, zoomIn, zoomOut, resetZoom };
}
