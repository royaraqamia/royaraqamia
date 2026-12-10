/**
 * A picture's real size, read from its header (#2326).
 *
 * A chat picture used to arrive with no shape of its own: the row was empty
 * until the bytes landed, and everything under it moved when they did. The
 * size is in the file already, before any decoder runs — PNG keeps it in the
 * first 24 bytes, WebP within the first 30, JPEG in the frame header near the
 * start — so one header read is enough to draw an `<img width height>` the
 * browser can reserve a row for.
 *
 * Only the bytes, never the DOM: the reader is plain data in and data out, so
 * the upload can call it on the device and a test can call it on a real file
 * without a canvas, a worker or an image decoder.
 *
 * JPEG (SOF0/1/2/9/10 and the arithmetic-coded pair), PNG and WebP are read;
 * anything else — GIF, AVIF, HEIC, SVG, a file that only claims to be a
 * picture — answers `null`, and the row keeps the behaviour it had before.
 */

import { IMAGE_SIDE_MAX } from '@/shared/image-limits';

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/**
 * How much of the file the header read looks at. A JPEG's frame header sits
 * after the EXIF block, which a phone camera fills with a thumbnail — tens of
 * kilobytes on a busy photo — so this is generous on purpose, and still a
 * slice rather than the file.
 */
export const IMAGE_HEADER_BYTES = 256 * 1024;

/** The size the picture claims, or `null` when the header is not one we know. */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  return readPng(bytes) ?? readJpeg(bytes) ?? readWebp(bytes);
}

function valid(width: number, height: number): ImageSize | null {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width < 1 || height < 1) return null;
  if (width > IMAGE_SIDE_MAX || height > IMAGE_SIDE_MAX) return null;
  return { width, height };
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) {
    text += String.fromCharCode(bytes[offset + index] ?? 0);
  }
  return text;
}

function uint16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function uint16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function uint32be(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function uint32le(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/** A 24-bit little-endian number, as WebP's extended header writes a canvas. */
function uint24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

/** `89 50 4E 47 …`, then the IHDR chunk: width and height are its first fields. */
function readPng(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return null;
  }
  if (ascii(bytes, 12, 4) !== 'IHDR') return null;
  return valid(uint32be(bytes, 16), uint32be(bytes, 20));
}

/** The markers a JPEG's frame header can use. */
function isStartOfFrame(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 && // DHT, a Huffman table
    marker !== 0xc8 && // JPG, a reserved extension
    marker !== 0xcc // DAC, arithmetic-coding conditioning
  );
}

/**
 * Walk the marker segments to the first frame header (SOF), which carries the
 * picture's own height and width — the scan itself is never read.
 */
function readJpeg(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 4) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    // Markers with no length field: SOI, TEM, and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    // End of image, or the scan starting before a frame header was found.
    if (marker === 0xd9 || marker === 0xda) return null;

    const length = uint16be(bytes, offset + 2);
    if (length < 2) return null;
    if (isStartOfFrame(marker)) {
      // length, precision, height, width — six bytes after the marker pair.
      if (offset + 9 > bytes.length) return null;
      return valid(uint16be(bytes, offset + 7), uint16be(bytes, offset + 5));
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * RIFF's `WEBP` container, with the size in whichever chunk the encoder chose:
 * `VP8 ` for a lossy picture, `VP8L` for a lossless one, and `VP8X` for an
 * extended (animated, alpha, or colour-profile) one, whose canvas is 24 bits.
 */
function readWebp(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;

  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8X') {
    return valid(uint24le(bytes, 24) + 1, uint24le(bytes, 27) + 1);
  }
  if (chunk === 'VP8 ') {
    // The chunk's first bytes are the frame tag, then the `9d 01 2a` start code.
    if ((bytes[23] ?? 0) !== 0x9d || (bytes[24] ?? 0) !== 0x01 || (bytes[25] ?? 0) !== 0x2a) {
      return null;
    }
    return valid(uint16le(bytes, 26) & 0x3fff, uint16le(bytes, 28) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    if ((bytes[20] ?? 0) !== 0x2f) return null;
    const packed = uint32le(bytes, 21);
    return valid((packed & 0x3fff) + 1, ((packed >> 14) & 0x3fff) + 1);
  }
  return null;
}
