import { getDocumentProxy, renderPageAsImage } from 'unpdf';

/**
 * A page's picture, rasterized by PDF.js on the server.
 *
 * Some PDFs ship broken font subsets (missing narrow glyphs, detached Arabic
 * joining forms) that a browser's own PDF renderer draws literally. PDF.js in
 * Node draws from the embedded glyph outlines through its built-in path
 * renderer, so a page picture is the last rung of the viewer's fallback ladder
 * and costs the same bounded document slot a turn's text read costs.
 *
 * The file is never written anywhere: one page is rendered per request, under
 * a byte ceiling, a page ceiling and a pixel ceiling that keeps the canvas and
 * its decode buffers well inside the single-process memory budget.
 */
export const PDF_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export const PDF_PREVIEW_MAX_PAGES = 200;
export const PDF_PREVIEW_CACHE_PAGES_MAX = 50;
export const PDF_PREVIEW_WIDTH_PX = 1_200;
export const PDF_PREVIEW_MAX_CANVAS_PIXELS = 16_777_216;
export type PdfRotation = 0 | 90 | 180 | 270;
export const PDF_ROTATIONS = [0, 90, 180, 270] as const satisfies readonly PdfRotation[];

export function parsePdfRotation(raw: string | null | undefined): PdfRotation | null {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (raw === '0' || raw === '90' || raw === '180' || raw === '270')
    return Number(raw) as PdfRotation;
  return null;
}

export type PdfPreviewFailure = 'too-large' | 'broken' | 'encrypted' | 'page';

export class PdfPreviewError extends Error {
  constructor(readonly reason: PdfPreviewFailure) {
    super(
      reason === 'too-large'
        ? 'the pdf is too large to preview'
        : reason === 'encrypted'
          ? 'the pdf is password-protected'
          : reason === 'page'
            ? 'the pdf page is outside the previewable range'
            : 'the pdf could not be rendered'
    );
    this.name = 'PdfPreviewError';
  }
}

export interface PdfPagePreview {
  bytes: Uint8Array;
  contentType: 'image/png';
  /** The page number rendered, 1-based. */
  page: number;
  /** The document's own page count, before the preview ceiling clips it. */
  pages: number;
}

export interface PdfPagesPreview {
  /** The document's own page count, before the cache ceiling clips it. */
  pages: number;
  files: { page: number; bytes: Uint8Array }[];
}

const CANVAS_IMPORT = () => import('@napi-rs/canvas');

async function rotatePng(bytes: Uint8Array, rotation: PdfRotation): Promise<Uint8Array> {
  if (rotation === 0) return bytes;
  const sharp = (await import('sharp')).default;
  const rotated = await sharp(Buffer.from(bytes)).rotate(rotation).png().toBuffer();
  return new Uint8Array(rotated);
}

function failure(error: unknown): PdfPreviewError {
  const name = (error as { name?: unknown } | null)?.name;
  return new PdfPreviewError(name === 'PasswordException' ? 'encrypted' : 'broken');
}

/**
 * One page as PNG. The caller checks membership and holds the shared document
 * slot; this function only owns the PDF.js parse, render and cleanup so a bad
 * file surfaces as a typed refusal rather than an arbitrary throw.
 */
export async function renderPdfPagePreview(
  bytes: Uint8Array,
  pageNumber: number,
  rotation: PdfRotation = 0
): Promise<PdfPagePreview> {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new PdfPreviewError('page');
  }
  if (bytes.byteLength > PDF_PREVIEW_MAX_BYTES) {
    throw new PdfPreviewError('too-large');
  }

  const document = await getDocumentProxy(new Uint8Array(bytes)).catch((error: unknown) => {
    throw failure(error);
  });

  try {
    if (pageNumber > document.numPages || pageNumber > PDF_PREVIEW_MAX_PAGES) {
      throw new PdfPreviewError('page');
    }

    const image = await renderPageAsImage(document, pageNumber, {
      canvasImport: CANVAS_IMPORT,
      width: PDF_PREVIEW_WIDTH_PX,
      format: 'png',
      maxCanvasPixels: PDF_PREVIEW_MAX_CANVAS_PIXELS,
    }).catch((error: unknown) => {
      throw failure(error);
    });

    return {
      bytes: await rotatePng(image, rotation),
      contentType: 'image/png',
      page: pageNumber,
      pages: document.numPages,
    };
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Renders the cacheable first pages of a document in one parse, for the
 * backfill cron. The caller writes each page and the page-count sidecar into
 * the private view bucket; a page past the ceiling is rendered on demand.
 */
export async function renderPdfPagesPreview(
  bytes: Uint8Array,
  maxPages: number = PDF_PREVIEW_CACHE_PAGES_MAX
): Promise<PdfPagesPreview> {
  if (bytes.byteLength > PDF_PREVIEW_MAX_BYTES) {
    throw new PdfPreviewError('too-large');
  }
  const document = await getDocumentProxy(new Uint8Array(bytes)).catch((error: unknown) => {
    throw failure(error);
  });
  try {
    if (document.numPages < 1) throw new PdfPreviewError('broken');
    const limit = Math.min(document.numPages, maxPages, PDF_PREVIEW_MAX_PAGES);
    const files: { page: number; bytes: Uint8Array }[] = [];
    for (let pageNumber = 1; pageNumber <= limit; pageNumber += 1) {
      const image = await renderPageAsImage(document, pageNumber, {
        canvasImport: CANVAS_IMPORT,
        width: PDF_PREVIEW_WIDTH_PX,
        format: 'png',
        maxCanvasPixels: PDF_PREVIEW_MAX_CANVAS_PIXELS,
      }).catch((error: unknown) => {
        throw failure(error);
      });
      files.push({ page: pageNumber, bytes: image });
    }
    return { pages: document.numPages, files };
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}
