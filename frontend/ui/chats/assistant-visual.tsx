'use client';

import { useEffect, useRef, useState } from 'react';

import { getChatMessageVisual } from '@/frontend/api/chats';
import { visualIntrinsicSize } from '@/shared/contracts/visual-constants';
import type { VisualSpec } from '@/shared/contracts/visual';

/**
 * How far ahead of the viewport a drawing is read. The page no longer carries
 * `visual_svg` (#2324), so the row asks for it before it can be seen and the
 * member never watches it appear.
 */
const VISUAL_ROOT_MARGIN = '600px 0px';

/**
 * Turn the assistant's SVG into a PNG in the page (ADR-0215).
 *
 * The deployment has no browser or ffmpeg on its Node service, so rasterizing
 * here is the only place that costs nothing. A thread reopened tomorrow draws
 * the same stored SVG the same way.
 *
 * A page read ships only the marker and the drawing's box (#2324): a row with
 * no inline `visual` reserves its space from `size` and fetches the SVG as it
 * approaches the viewport, the same rule an attachment picture follows (#2302).
 * A drawing that arrived with the turn, or from the device's copy, still draws
 * without a second read.
 */
export function AssistantVisual({
  visual,
  messageId,
  hasVisual,
  size,
}: {
  visual: VisualSpec | null | undefined;
  /** The row this drawing belongs to, when it is fetched on demand (#2324). */
  messageId?: string;
  /** The page read's marker: this row has a drawing to fetch (#2324). */
  hasVisual?: boolean;
  /** The drawing's intrinsic box, so its space is reserved before it arrives. */
  size?: { width: number; height: number } | null;
}) {
  const [fetched, setFetched] = useState<VisualSpec | null>(null);
  const [near, setNear] = useState(false);
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement | null>(null);
  const created = useRef<string[]>([]);

  const drawing = visual ?? fetched;
  const wanted = Boolean(!drawing && hasVisual && messageId);
  const box = size ?? (drawing ? visualIntrinsicSize(drawing.svg) : null);
  const boxStyle = box
    ? { aspectRatio: `${box.width} / ${box.height}`, maxWidth: `${box.width}px` }
    : undefined;

  /**
   * The bytes are asked for when the drawing is nearly on screen, not when the
   * row mounts: a long thread holds every row, and only the ones the reader can
   * reach should cost a request. An engine without `IntersectionObserver` reads
   * at once, which is the behaviour this replaced.
   */
  useEffect(() => {
    if (!wanted || near) return;
    const node = anchor.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: VISUAL_ROOT_MARGIN }
    );

    // An element with no layout at all — a renderer that lays nothing out, a
    // panel closed with `display: none` — cannot be judged off screen, and an
    // observer would never call back for it. Reading is the safe answer.
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setNear(true);
      return;
    }

    observer.observe(node);
    return () => observer.disconnect();
  }, [wanted, near]);

  useEffect(() => {
    if (!wanted || !near || !messageId) return;
    let live = true;

    void getChatMessageVisual(messageId)
      .then((spec) => {
        if (live && spec) setFetched(spec);
      })
      .catch(() => {
        // The row keeps its space; a drawing that will not load is not an
        // outage the thread reports.
      });

    return () => {
      live = false;
    };
  }, [wanted, near, messageId]);

  useEffect(() => {
    setPngUrl(null);
    if (!drawing?.svg) return;
    let cancelled = false;
    const svgUrl = URL.createObjectURL(new Blob([drawing.svg], { type: 'image/svg+xml' }));
    created.current.push(svgUrl);
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth * 2;
      canvas.height = image.naturalHeight * 2;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (cancelled || !blob) return;
        const url = URL.createObjectURL(blob);
        created.current.push(url);
        setPngUrl(url);
      }, 'image/png');
    };
    image.src = svgUrl;
    return () => {
      cancelled = true;
    };
  }, [drawing]);

  useEffect(
    () => () => {
      for (const url of created.current) URL.revokeObjectURL(url);
    },
    []
  );

  if (!drawing) {
    // No marker, no drawing: the row has nothing to reserve or fetch.
    if (!wanted) return null;
    return (
      <figure className="mt-2">
        <div
          ref={anchor}
          aria-hidden="true"
          data-chat-visual-pending={messageId}
          className="rounded-lg"
          style={boxStyle ?? { minHeight: '1px' }}
        />
      </figure>
    );
  }

  return (
    <figure className="mt-2">
      <div style={boxStyle}>
        {/* The SVG itself is the fallback while the canvas is still rasterizing. */}
        <img
          src={pngUrl ?? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`}
          alt={drawing.caption ?? 'رسم توضيحي'}
          className={
            box
              ? 'h-full w-full rounded-lg border border-border/50 object-contain'
              : 'max-w-full rounded-lg border border-border/50'
          }
        />
      </div>
      {drawing.caption ? (
        <figcaption className="mt-1 text-xs opacity-70">{drawing.caption}</figcaption>
      ) : null}
    </figure>
  );
}
