'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Pinch, pan, double-tap zoom and swipe navigation for the viewer's stage.
 * Adapted from the portfolio gallery's gestures so a picture in a chat behaves
 * like one there; the differences are that the zoom state resets when the
 * attachment changes and the handlers stay inert for non-visual files.
 */
const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_PX = 50;

export interface ViewerZoom {
  scale: number;
  x: number;
  y: number;
}

const initialZoom: ViewerZoom = { scale: 1, x: 0, y: 0 };

interface TouchOrigin {
  x: number;
  y: number;
  time: number;
  baseX: number;
  baseY: number;
}

export function useViewerGestures({
  itemKey,
  onNext,
  onPrevious,
  gesturesEnabled = true,
}: {
  itemKey: string | null;
  onNext: () => void;
  onPrevious: () => void;
  gesturesEnabled?: boolean;
}) {
  const [zoom, setZoom] = useState<ViewerZoom>(initialZoom);
  const touchStart = useRef<TouchOrigin | null>(null);
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const pinchScale = useRef(MIN_SCALE);
  const frame = useRef<number | null>(null);
  const lastTap = useRef(0);

  const resetZoom = useCallback(() => setZoom(initialZoom), []);
  const zoomIn = useCallback(
    () => setZoom((prev) => ({ ...prev, scale: Math.min(MAX_SCALE, prev.scale * 1.5) })),
    []
  );
  const zoomOut = useCallback(
    () =>
      setZoom((prev) => {
        const scale = Math.max(MIN_SCALE, prev.scale / 1.5);
        return scale === MIN_SCALE ? initialZoom : { ...prev, scale };
      }),
    []
  );

  useEffect(() => {
    setZoom(initialZoom);
    touchStart.current = null;
    pinch.current = null;
  }, [itemKey]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    []
  );

  const isZoomed = zoom.scale > MIN_SCALE;

  const onTouchStart = (event: React.TouchEvent) => {
    if (!gesturesEnabled) return;
    if (event.touches.length === 1) {
      const touch = event.touches[0]!;
      touchStart.current = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        baseX: zoom.x,
        baseY: zoom.y,
      };
    } else if (event.touches.length === 2 && isZoomed) {
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      const dx = a.clientX - b.clientX;
      const dy = a.clientY - b.clientY;
      pinch.current = { dist: Math.max(1, Math.hypot(dx, dy)), scale: zoom.scale };
    }
  };

  const onTouchMove = (event: React.TouchEvent) => {
    if (!gesturesEnabled) return;
    if (event.touches.length === 2 && pinch.current && isZoomed) {
      event.preventDefault();
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      const dist = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
      pinchScale.current = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, pinch.current.scale * (dist / pinch.current.dist))
      );
      if (frame.current === null) {
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          setZoom((prev) => ({ ...prev, scale: pinchScale.current }));
        });
      }
    } else if (event.touches.length === 1 && touchStart.current && isZoomed) {
      const touch = event.touches[0]!;
      const origin = touchStart.current;
      setZoom((prev) => ({
        ...prev,
        x: origin.baseX + (touch.clientX - origin.x),
        y: origin.baseY + (touch.clientY - origin.y),
      }));
    }
  };

  const onTouchEnd = (event: React.TouchEvent) => {
    if (!gesturesEnabled) return;
    const origin = touchStart.current;
    if (event.changedTouches.length === 1 && origin) {
      const touch = event.changedTouches[0]!;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      const elapsed = Date.now() - origin.time;

      if (!isZoomed && Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 2) {
        if (dx < 0) onNext();
        else onPrevious();
        touchStart.current = null;
        pinch.current = null;
        return;
      }

      if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && elapsed < 300) {
        const now = Date.now();
        if (now - lastTap.current < 300 && now - lastTap.current > 50) {
          setZoom((prev) =>
            prev.scale > MIN_SCALE ? initialZoom : { ...initialZoom, scale: DOUBLE_TAP_SCALE }
          );
          lastTap.current = 0;
          touchStart.current = null;
          pinch.current = null;
          return;
        }
        lastTap.current = now;
      }
    }

    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
      setZoom((prev) => ({ ...prev, scale: pinchScale.current }));
    }
    touchStart.current = null;
    pinch.current = null;
  };

  const onDoubleClick = () => {
    if (!gesturesEnabled) return;
    setZoom((prev) =>
      prev.scale > MIN_SCALE ? initialZoom : { ...initialZoom, scale: DOUBLE_TAP_SCALE }
    );
  };

  return {
    zoom,
    isZoomed,
    resetZoom,
    zoomIn,
    zoomOut,
    gestureProps: { onTouchStart, onTouchMove, onTouchEnd, onDoubleClick },
  };
}
