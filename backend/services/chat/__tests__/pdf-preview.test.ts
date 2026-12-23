import { describe, expect, it } from 'vitest';

import sharp from 'sharp';

import {
  PDF_PREVIEW_MAX_BYTES,
  PdfPreviewError,
  parsePdfRotation,
  renderPdfPagePreview,
  renderPdfPagesPreview,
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

  it('rotates a page picture clockwise by the requested degrees', async () => {
    const page = pdfDocument(['Rotate me']);
    const plain = await sharp(
      new Uint8Array((await renderPdfPagePreview(page, 1)).bytes)
    ).metadata();
    const rotated = await sharp(
      new Uint8Array((await renderPdfPagePreview(page, 1, 90)).bytes)
    ).metadata();

    expect(plain.width).toBeGreaterThan(0);
    expect(plain.height).toBeGreaterThan(0);
    expect(rotated.width).toBe(plain.height);
    expect(rotated.height).toBe(plain.width);
    expect(parsePdfRotation('0')).toBe(0);
    expect(parsePdfRotation('90')).toBe(90);
    expect(parsePdfRotation('45')).toBeNull();
    expect(parsePdfRotation(null)).toBe(0);
  });

  it('renders the cacheable first pages in one pass for the backfill', async () => {
    const rendered = await renderPdfPagesPreview(pdfDocument(['One', 'Two', 'Three']), 2);

    expect(rendered.pages).toBe(3);
    expect(rendered.files.map((file) => file.page)).toEqual([1, 2]);
    for (const file of rendered.files) {
      expect(Array.from(file.bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
    }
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
