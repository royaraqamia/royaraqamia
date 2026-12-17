'use client';

import type { RefCallback, RefObject } from 'react';

/**
 * A picture opened from a chat, drawn at its natural size inside the stage.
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
  isZoomed,
  stageRef,
  imageRef,
  onError,
}: {
  url: string;
  name: string;
  isZoomed: boolean;
  stageRef: RefCallback<HTMLDivElement>;
  imageRef: RefObject<HTMLImageElement | null>;
  onError?: () => void;
}) {
  return (
    <div
      ref={stageRef}
      className="flex h-full w-full touch-none select-none items-center justify-center overflow-hidden bg-black/40"
    >
      {/* The transform is the one thing layout tokens cannot express: a pinch
          is a continuous value, not a named step. The hook writes it straight
          to this node so a 60 Hz gesture never re-renders the dialog. */}
      <img
        ref={imageRef}
        src={url}
        alt={name}
        draggable={false}
        decoding="async"
        onError={onError}
        className={`max-h-full max-w-full select-none object-contain ${
          isZoomed ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      />
    </div>
  );
}
