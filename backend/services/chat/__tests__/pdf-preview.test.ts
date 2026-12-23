import { describe, expect, it } from 'vitest';

import {
  PDF_PREVIEW_MAX_BYTES,
  PdfPreviewError,
  renderPdfPagePreview,
} from '@/backend/services/chat/pdf-preview';
import { pdfDocument } from './document-fixtures';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('renderPdfPagePreview', () => {
  it('renders one page as a bounded PNG and reports the page count', async () => {
    const preview = await renderPdfPagePreview(
      pdfDocument(['First page text', 'Second page text']),
      2
    );

    expect(preview.contentType).toBe('image/png');
    expect(preview.page).toBe(2);
    expect(preview.pages).toBe(2);
    expect(Array.from(preview.bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
  });

  it('refuses a page outside the document before rasterizing it', async () => {
    const bytes = pdfDocument(['Only page']);

    await expect(renderPdfPagePreview(bytes, 0)).rejects.toMatchObject({ reason: 'page' });
    await expect(renderPdfPagePreview(bytes, 2)).rejects.toBeInstanceOf(PdfPreviewError);
    await expect(renderPdfPagePreview(bytes, 2)).rejects.toMatchObject({ reason: 'page' });
  });

  it('refuses a file that is not a PDF and an oversized file', async () => {
    await expect(renderPdfPagePreview(new Uint8Array([1, 2, 3, 4]), 1)).rejects.toMatchObject({
      reason: 'broken',
    });

    const oversized = new Uint8Array(PDF_PREVIEW_MAX_BYTES + 1);
    await expect(renderPdfPagePreview(oversized, 1)).rejects.toMatchObject({
      reason: 'too-large',
    });
  });
});
