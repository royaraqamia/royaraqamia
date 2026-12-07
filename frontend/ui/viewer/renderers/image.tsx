'use client';

import type { ViewerZoom } from '../use-viewer-gestures';

/**
 * A picture opened from a chat, drawn at its natural size inside the stage.
 * The signed URL is only ever given to an `<img>`, never to a document frame:
 * the file's declared type decides nothing here (issue #1852).
 */
export function ViewerImage({
  url,
  name,
  zoom,
  isZoomed,
  gestureProps,
}: {
  url: string;
  name: string;
  zoom: ViewerZoom;
  isZoomed: boolean;
  gestureProps: React.DOMAttributes<HTMLDivElement>;
}) {
  return (
    <div
      {...gestureProps}
      className={`flex h-full w-full items-center justify-center overflow-hidden bg-black/40 ${
        isZoomed ? 'touch-action-none' : 'touch-action-manipulation'
      }`}
    >
      {/* The transform is the one thing layout tokens cannot express: a pinch
          is a continuous value, not a named step. */}
      <img
        src={url}
        alt={name}
        draggable={false}
        className={`max-h-full max-w-full select-none object-contain ${isZoomed ? 'cursor-grab' : ''}`}
        style={
          isZoomed
            ? {
                transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
                transformOrigin: 'center center',
                willChange: 'transform',
              }
            : undefined
        }
      />
    </div>
  );
}
