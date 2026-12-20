import { describe, expect, it } from 'vitest';

import {
  nextPdfRotation,
  PDF_ZOOM_PERCENTAGES,
  pdfScaleForZoom,
  pdfViewportRotation,
  pdfZoomFromValue,
  pdfZoomValue,
  rotatePageBox,
} from '../pdf-layout';

describe('PDF view geometry', () => {
  it('fits the page width inside the host padding', () => {
    const scale = pdfScaleForZoom(
      { mode: 'fit-width' },
      { width: 600, height: 800 },
      { width: 632, height: 400 }
    );
    expect(scale).toBe(1);
  });

  it('fits the whole page on both axes for fit page', () => {
    const scale = pdfScaleForZoom(
      { mode: 'fit-page' },
      { width: 600, height: 800 },
      { width: 332, height: 432 }
    );
    // width: 300/600 = 0.5, height: 400/800 = 0.5
    expect(scale).toBe(0.5);
  });

  it('takes a percentage of the natural size regardless of the host', () => {
    expect(
      pdfScaleForZoom(
        { mode: 'percentage', percent: 125 },
        { width: 600, height: 800 },
        { width: 200, height: 200 }
      )
    ).toBe(1.25);
  });

  it('clamps unreasonable scales and ignores bad percentages', () => {
    expect(
      pdfScaleForZoom({ mode: 'fit-width' }, { width: 600, height: 800 }, { width: 20, height: 20 })
    ).toBe(0.1);
    expect(pdfZoomFromValue('bogus')).toEqual({ mode: 'fit-width' });
    expect(
      pdfScaleForZoom(
        { mode: 'percentage', percent: -5 },
        { width: 10, height: 10 },
        { width: 100, height: 100 }
      )
    ).toBe(1);
  });

  it('maps the select values to zoom states', () => {
    expect(pdfZoomValue({ mode: 'fit-page' })).toBe('fit-page');
    expect(pdfZoomValue({ mode: 'percentage', percent: 150 })).toBe('150');
    expect(pdfZoomFromValue('75')).toEqual({ mode: 'percentage', percent: 75 });
    expect(PDF_ZOOM_PERCENTAGES).toContain(100);
  });

  it('adds page and member rotation modulo four right angles', () => {
    expect(pdfViewportRotation(90, 0)).toBe(90);
    expect(pdfViewportRotation(270, 90)).toBe(0);
    expect(pdfViewportRotation(0, 270)).toBe(270);
    expect(nextPdfRotation(270)).toBe(0);
  });

  it('swaps dimensions for quarter turns of the placeholder box', () => {
    expect(rotatePageBox({ width: 600, height: 800 }, 0)).toEqual({ width: 600, height: 800 });
    expect(rotatePageBox({ width: 600, height: 800 }, 90)).toEqual({ width: 800, height: 600 });
    expect(rotatePageBox({ width: 600, height: 800 }, 180)).toEqual({ width: 600, height: 800 });
    expect(rotatePageBox({ width: 600, height: 800 }, 270)).toEqual({ width: 800, height: 600 });
  });
});
