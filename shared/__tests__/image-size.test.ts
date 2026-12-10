import { describe, expect, it } from 'vitest';

import { readImageSize } from '@/shared/image-size';

/** Real bytes, encoded by a browser's own canvas: 48 x 32 in each format. */
const JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAgADADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCICQrAAAAAAAAAAP/Z';

/** Chromium's WebP is an extended (`VP8X`) one: a canvas box, not a frame box. */
const WEBP =
  'data:image/webp;base64,UklGRiYCAABXRUJQVlA4WAoAAAAgAAAALwAAHwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZVUDggOAAAADADAJ0BKjAAIAA+0WatUSglpCKlaAEAGglnAHYAAFfwW8AA/txR/+pGGLsf//wG6+LWIq7FpwAA';

/** 64 x 48, the PNG the seed's shape stand-in is modelled on. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAYAAAChS3wfAAAAnElEQVR4AeyVsQ2AAAzDEP9wC3/w/w57log1NhJD1SmOC+f13C/5PQ/4IwC4AIcGaACcgCcAF8CPoCfgCcAJeAJwAXh/gSzcE0gitFkDaI1nXg1IIrRZA2iNZ14NSCK0WQNojWdeDUgitFkD1htv+TSgEVrfa8B6wy2fBjRC63sNWG+45dOARmh9rwHrDbd8GtAIre81YK3hv3k+AAAA//+PycPTAAAABklEQVQDAFDAeaGz7KNNAAAAAElFTkSuQmCC';

function bytes(dataUrl: string): Uint8Array {
  return new Uint8Array(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
}

describe('readImageSize', () => {
  it('reads a JPEG frame header past its colour profile', () => {
    expect(readImageSize(bytes(JPEG))).toEqual({ width: 48, height: 32 });
  });

  it('reads a PNG IHDR chunk', () => {
    expect(readImageSize(bytes(PNG))).toEqual({ width: 64, height: 48 });
  });

  it('reads a WebP canvas from its extended header', () => {
    expect(readImageSize(bytes(WEBP))).toEqual({ width: 48, height: 32 });
  });

  it('answers nothing for a file that is not a picture', () => {
    const text = new TextEncoder().encode('سلام، هذا ملف نصي وليس صورة\n');
    expect(readImageSize(text)).toBeNull();
  });

  it('answers nothing for a picture format the reader does not know', () => {
    // A GIF header is real and well-formed, and still not one of the three the
    // thread reserves a row from: the row keeps the behaviour it had.
    const gif = new TextEncoder().encode('GIF89a\x40\x00\x30\x00\x00\x00\x00;');
    expect(readImageSize(gif)).toBeNull();
  });

  it('answers nothing for a header too short to hold a size', () => {
    expect(readImageSize(bytes(PNG).slice(0, 12))).toBeNull();
    expect(readImageSize(bytes(JPEG).slice(0, 8))).toBeNull();
  });
});
