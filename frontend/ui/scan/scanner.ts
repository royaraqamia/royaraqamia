// The Scanner's decoding engine, chosen per device and kept off the main thread.
//
// A browser with its own `BarcodeDetector` decodes in-process; anything else
// (Safari, Firefox) gets the WASM worker. Both answer the same `ScanEngine`
// shape, so the page never knows which one it is talking to (ADR-0035).

import { SCAN_FORMATS } from '@/shared/contracts/scan';
import { SCAN_FIXTURE_PAYLOAD, scanFixtureFrame } from './detector-fixture';
import type { DetectedCode, ScanFrameRequest, ScanFrameResponse } from './scan-worker';

/** The longest side of a frame handed to a detector while scanning live video. */
export const SCAN_MAX_FRAME_WIDTH = 800;

/** The widest side handed to a detector for an uploaded image. */
export const SCAN_MAX_UPLOAD_WIDTH = 2000;

/** Largest image we will decode from a file, in bytes. */
export const SCAN_MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

/** The most decoded pixels we will accept from one uploaded file. */
export const SCAN_MAX_UPLOAD_PIXELS = 40_000_000;

export interface ScanDetectOptions {
  /**
   * Ask every engine and merge the answers. Used for an uploaded image, where
   * one frame must find every code the device can read; live frames stay on the
   * native fast path and ask the fallback only when needed.
   */
  union?: boolean;
}

export interface ScanEngine {
  /** Which decoder answered: the browser's own, our WASM worker, or both. */
  readonly kind: 'native' | 'wasm' | 'hybrid';
  /** One line naming the decoder and the formats it was asked for, for field diagnostics. */
  readonly detail: string;
  detect(image: ImageData, options?: ScanDetectOptions): Promise<DetectedCode[]>;
  dispose(): void;
}

interface NativeDetectedBarcode {
  rawValue: string;
  format: string;
  boundingBox: DOMRectReadOnly;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeDetectedBarcode[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

/** How long one decode may take before the detector behind it is given up on. */
const DETECT_TIMEOUT_MS = 4000;

/**
 * The detector's answer, or a rejection when it takes too long.
 *
 * A stalled decode is worse than a failed one: the frame loop serialises on it,
 * so a promise that never settles means nothing is ever read again and the
 * visitor is left with a live preview that does nothing.
 */
function withDetectTimeout<T>(answer: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('انتهت مهلة قراءة الرَّمز.')), DETECT_TIMEOUT_MS);
    answer.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('تعذَّرت قراءة الرَّمز.'));
      }
    );
  });
}

/**
 * Whether the detector can read a symbol we know the answer to.
 *
 * Existing is not the same as answering, and answering is not the same as
 * working. Chrome on Android builds its barcode backend as a component that may
 * be missing on the device, and a detector without it reports nothing for every
 * frame — the camera preview reads nothing, uploads fail, and no error is raised
 * to give the game away. So the detector has to read one known symbol before it
 * is handed the camera; anything less and the WASM engine takes over (ADR-0035
 * rejects a native detector that cannot keep the promise).
 */
async function nativeDetectorReadsFixture(detector: NativeBarcodeDetector): Promise<boolean> {
  try {
    const found = await withDetectTimeout(detector.detect(scanFixtureFrame()));
    return found.some((code) => code.rawValue === SCAN_FIXTURE_PAYLOAD);
  } catch {
    return false;
  }
}

function toDetectedCode(code: NativeDetectedBarcode): DetectedCode {
  return {
    rawValue: code.rawValue,
    format: String(code.format),
    box: {
      x: code.boundingBox.x,
      y: code.boundingBox.y,
      width: code.boundingBox.width,
      height: code.boundingBox.height,
    },
  };
}

/**
 * The browser's own detector, when it exists *and* supports enough of what we
 * promise. A native detector that knows only `qr_code` would silently break the
 * "any QR & barcode" promise, so a thin one is rejected in favour of the worker.
 */
/** Whether this browser exposes its own barcode detector at all. */
function hasBarcodeDetector(): boolean {
  return Boolean(
    (globalThis as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
      .BarcodeDetector
  );
}

async function createNativeEngine(): Promise<{
  engine: ScanEngine;
  missing: string[];
} | null> {
  const Detector = (globalThis as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
    .BarcodeDetector;
  if (!Detector) return null;
  let formats: string[] = [...SCAN_FORMATS];
  let missing: string[] = [];
  try {
    const supported = await Detector.getSupportedFormats?.();
    if (supported && supported.length > 0) {
      formats = SCAN_FORMATS.filter((format) => supported.includes(format));
      missing = SCAN_FORMATS.filter((format) => !supported.includes(format));
      // A detector that supports none of our formats has nothing to lend us;
      // a partial one becomes the fast half of a hybrid engine.
      if (formats.length === 0) return null;
    }
  } catch {
    formats = [...SCAN_FORMATS];
  }

  try {
    const detector = new Detector({ formats });
    // Constructing a detector proves nothing: on Android the service behind it
    // can be absent, and reading a symbol we know is the only way to find out.
    if (!(await nativeDetectorReadsFixture(detector))) return null;
    return {
      missing,
      engine: {
        kind: 'native',
        detail: `native (${formats.join(', ')})`,
        async detect(image) {
          const found = await withDetectTimeout(detector.detect(image));
          return found.map(toDetectedCode);
        },
        dispose() {
          // Nothing to release: the browser owns the decoder.
        },
      },
    };
  } catch {
    return null;
  }
}

function createWasmEngine(detail = 'wasm (self-hosted zxing)'): ScanEngine {
  const pending = new Map<
    number,
    { resolve: (codes: DetectedCode[]) => void; reject: (error: Error) => void }
  >();
  let nextId = 0;
  let worker: Worker | null = null;
  let disposed = false;

  function fail(error: Error) {
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
  }

  function createWorker(): Worker {
    const next = new Worker(new URL('./scan-worker.ts', import.meta.url), { type: 'module' });
    next.onmessage = (event: MessageEvent<ScanFrameResponse>) => {
      const message = event.data;
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if ('error' in message) entry.reject(new Error(message.error));
      else entry.resolve(message.codes);
    };
    next.onerror = () => {
      if (worker === next) worker = null;
      next.terminate();
      fail(new Error('تعذَّر تشغيل محرِّك القراءة.'));
    };
    next.onmessageerror = () => {
      if (worker === next) worker = null;
      next.terminate();
      fail(new Error('تعذَّرت قراءة رد محرِّك القراءة.'));
    };
    return next;
  }

  function resetWorker(error: Error) {
    const current = worker;
    worker = null;
    if (current) current.terminate();
    fail(error);
  }

  return {
    kind: 'wasm',
    detail,
    detect(image) {
      if (disposed) return Promise.reject(new Error('أُوقِف محرِّك القراءة.'));
      let current: Worker;
      try {
        worker ??= createWorker();
        current = worker;
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('تعذَّر تشغيل المحرِّك.'));
      }
      nextId += 1;
      const id = nextId;
      const answer = new Promise<DetectedCode[]>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const request: ScanFrameRequest = { id, image };
        try {
          // The pixel buffer is handed over rather than copied.
          current.postMessage(request, [image.data.buffer as ArrayBuffer]);
        } catch (error) {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error('تعذَّر إرسال الإطار.'));
        }
      });
      return withDetectTimeout(answer).catch((error: unknown) => {
        const reason = error instanceof Error ? error : new Error('تعذَّرت قراءة الرَّمز.');
        // A request still pending here timed out; recycle the worker so the next
        // attempt gets a fresh module instead of the stalled one.
        if (pending.delete(id)) resetWorker(reason);
        throw reason;
      });
    },
    dispose() {
      disposed = true;
      const current = worker;
      worker = null;
      if (current) current.terminate();
      fail(new Error('أُوقِف محرِّك القراءة.'));
    },
  };
}

function mergeCodes(codes: DetectedCode[]): DetectedCode[] {
  const seen = new Set<string>();
  const merged: DetectedCode[] = [];
  for (const code of codes) {
    const key = `${code.format}:${code.rawValue}:${code.box.x}:${code.box.y}:${code.box.width}:${code.box.height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(code);
  }
  return merged;
}

function createHybridEngine(
  native: ScanEngine,
  fallback: ScanEngine,
  nativeFormats: readonly string[]
): ScanEngine {
  let frames = 0;
  let nativeUsable = true;
  return {
    kind: 'hybrid',
    detail: `native (${nativeFormats.join(', ')}) + ${fallback.detail}`,
    async detect(image, options) {
      const found: DetectedCode[] = [];
      if (nativeUsable) {
        try {
          found.push(...(await native.detect(image, options)));
        } catch {
          nativeUsable = false;
        }
      }
      frames += 1;
      // Uploads ask both engines; live frames keep the native fast path and
      // ask the fallback for every unsupported-format chance (alternating
      // frames, so a databar or Micro QR resolves in a fraction of a second).
      const shouldFallback =
        !nativeUsable || options?.union === true || (found.length === 0 && frames % 2 === 1);
      if (shouldFallback) found.push(...(await fallback.detect(image, options)));
      return mergeCodes(found);
    },
    dispose() {
      native.dispose();
      fallback.dispose();
    },
  };
}

/** The best decoder this device can offer. */
export async function createScanEngine(): Promise<ScanEngine> {
  const native = await createNativeEngine();
  let engine: ScanEngine;
  if (native && native.missing.length === 0) {
    engine = native.engine;
  } else if (native) {
    const fallback = createWasmEngine(`wasm (native lacks ${native.missing.join(', ')})`);
    engine = createHybridEngine(
      native.engine,
      fallback,
      SCAN_FORMATS.filter((format) => !native.missing.includes(format))
    );
  } else {
    // Naming *why* the browser's detector was passed over is the difference
    // between a bug report we can act on and one we cannot.
    engine = createWasmEngine(
      hasBarcodeDetector() ? 'wasm (native detector present, but it failed the check)' : undefined
    );
  }

  // Which decoder a device ended up with is the first thing worth knowing when
  // a camera session reads nothing in the field.
  console.info(`[scan] decoding with ${engine.detail}`);
  return engine;
}

/**
 * Draws a video frame or a decoded image into a scratch canvas and reads it back
 * as pixels. The canvas is never attached to the document.
 */
/** The largest frame that fits inside a `maxSide` square, keeping its ratio. */
export function fitFrameSize(sourceWidth: number, sourceHeight: number, maxSide: number) {
  const scale = Math.min(1, maxSide / sourceWidth, maxSide / sourceHeight);
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

export class FrameGrabber {
  private readonly canvas = document.createElement('canvas');
  private context: CanvasRenderingContext2D | null = null;
  private width = 0;
  private height = 0;

  grab(
    source: CanvasImageSource,
    sourceWidth: number,
    sourceHeight: number,
    maxSide: number
  ): ImageData | null {
    if (!sourceWidth || !sourceHeight) return null;

    const { width, height } = fitFrameSize(sourceWidth, sourceHeight, maxSide);

    if (this.width !== width || this.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.width = width;
      this.height = height;
      this.context = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.context) return null;

    // A transparent PNG has RGB 0 in its empty pixels; without a white matte
    // the decoder treats the whole symbol as black and finds nothing.
    this.context.setTransform(1, 0, 0, 1, 0, 0);
    this.context.globalAlpha = 1;
    this.context.fillStyle = '#ffffff';
    this.context.fillRect(0, 0, width, height);
    this.context.drawImage(source, 0, 0, width, height);
    return this.context.getImageData(0, 0, width, height);
  }
}

/** Decodes an uploaded image file into pixels for the engine. */
export async function imageDataFromFile(file: File): Promise<ImageData> {
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height) throw new Error('تعذَّر قراءة الصُّورة.');
    if (bitmap.width * bitmap.height > SCAN_MAX_UPLOAD_PIXELS) {
      throw new Error('الصُّورة أكبر من أن تُقرأ بأمان.');
    }
    const frame = new FrameGrabber().grab(
      bitmap,
      bitmap.width,
      bitmap.height,
      SCAN_MAX_UPLOAD_WIDTH
    );
    if (!frame) throw new Error('تعذَّر قراءة الصُّورة.');
    return frame;
  } finally {
    bitmap.close();
  }
}

/** The largest code in the frame — what a visitor is most likely pointing at. */
export function largestCode(codes: DetectedCode[]): DetectedCode | null {
  let best: DetectedCode | null = null;
  let bestArea = -1;
  for (const code of codes) {
    const area = code.box.width * code.box.height;
    if (area > bestArea) {
      bestArea = area;
      best = code;
    }
  }
  return best;
}

/** The smallest code containing a point, so a tap picks the box under the finger. */
export function codeAtPoint(codes: DetectedCode[], x: number, y: number): DetectedCode | null {
  let match: DetectedCode | null = null;
  let smallest = Number.POSITIVE_INFINITY;
  for (const code of codes) {
    const { x: boxX, y: boxY, width, height } = code.box;
    if (x < boxX || y < boxY || x > boxX + width || y > boxY + height) continue;
    const area = width * height;
    if (area < smallest) {
      smallest = area;
      match = code;
    }
  }
  return match;
}
