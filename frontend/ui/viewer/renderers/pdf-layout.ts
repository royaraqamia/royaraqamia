/**
 * Zoom and view geometry for the PDF reader.
 *
 * A PDF page's natural size depends on its own `/Rotate` entry and the
 * member's rotation; everything else here is plain arithmetic so the toolbar,
 * the page renderer and the tests agree on one definition of "fit width",
 * "fit page" and a percentage.
 */
export type PdfZoom =
  | { readonly mode: 'fit-width' }
  | { readonly mode: 'fit-page' }
  | { readonly mode: 'percentage'; readonly percent: number };

export const PDF_ZOOM_PERCENTAGES = [50, 75, 100, 125, 150, 200] as const;

/** Enough room that a page is still recognisable; 500% is where zooming stops helping. */
export const PDF_MIN_SCALE = 0.1;
export const PDF_MAX_SCALE = 5;

/** The page host's padding (`p-4` on the scrolling list). */
export const PDF_HOST_PADDING = 32;

export interface PdfPageBox {
  readonly width: number;
  readonly height: number;
}

export function clampPdfScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(PDF_MAX_SCALE, Math.max(PDF_MIN_SCALE, scale));
}

/**
 * The rotation PDF.js should draw with: the page's own rotation plus the
 * member's, wrapped to the four right angles.
 */
export function pdfViewportRotation(pageRotation: number, userRotation: number): number {
  const total = (Math.round(pageRotation / 90) * 90 + Math.round(userRotation / 90) * 90) % 360;
  return total < 0 ? total + 360 : total;
}

/** A box after a right-angle rotation, without needing a page proxy. */
export function rotatePageBox(box: PdfPageBox, rotation: number): PdfPageBox {
  const quarter = ((Math.round(rotation / 90) % 4) + 4) % 4;
  return quarter % 2 === 0 ? box : { width: box.height, height: box.width };
}

/**
 * The scale for one page in the current host box. Fit-width matches the
 * usable width; fit-page keeps the whole page inside the host on both axes;
 * a percentage is the page's own natural size and is not shrunk by the host.
 */
export function pdfScaleForZoom(zoom: PdfZoom, base: PdfPageBox, host: PdfPageBox): number {
  const usableWidth = Math.max(1, host.width - PDF_HOST_PADDING);
  const usableHeight = Math.max(1, host.height - PDF_HOST_PADDING);
  const width = Math.max(1, base.width);
  const height = Math.max(1, base.height);

  if (zoom.mode === 'fit-width') return clampPdfScale(usableWidth / width);
  if (zoom.mode === 'fit-page') {
    return clampPdfScale(Math.min(usableWidth / width, usableHeight / height));
  }
  if (!Number.isFinite(zoom.percent) || zoom.percent <= 0) return 1;
  return clampPdfScale(zoom.percent / 100);
}

/** The `<select>` value for a zoom state. */
export function pdfZoomValue(zoom: PdfZoom): string {
  return zoom.mode === 'percentage' ? String(zoom.percent) : zoom.mode;
}

export function pdfZoomFromValue(value: string): PdfZoom {
  if (value === 'fit-width' || value === 'fit-page') return { mode: value };
  const percent = Number(value);
  if (!Number.isFinite(percent) || percent <= 0) return { mode: 'fit-width' };
  return { mode: 'percentage', percent: Math.min(500, Math.max(10, Math.round(percent))) };
}

export function nextPdfRotation(rotation: number): number {
  return (((rotation + 90) % 360) + 360) % 360;
}
