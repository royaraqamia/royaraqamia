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
export const PDF_PREVIEW_WIDTH_PX = 1_200;
export const PDF_PREVIEW_MAX_CANVAS_PIXELS = 16_777_216;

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
  pageNumber: number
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
      canvasImport: () => import('@napi-rs/canvas'),
      width: PDF_PREVIEW_WIDTH_PX,
      format: 'png',
      maxCanvasPixels: PDF_PREVIEW_MAX_CANVAS_PIXELS,
    }).catch((error: unknown) => {
      throw failure(error);
    });

    return {
      bytes: image,
      contentType: 'image/png',
      page: pageNumber,
      pages: document.numPages,
    };
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}
