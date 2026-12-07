import { describe, expect, it } from 'vitest';

import { fileViewerKind } from '@/shared/contracts/file-viewer';
import { generatedFileUrl } from '@/frontend/ui/viewer/generated-file-viewer';
import { qrViewerSource } from '../qr-viewer-source';

describe('qrViewerSource', () => {
  it('rasterises the locally generated QR as a PNG the image renderer can draw', () => {
    const source = qrViewerSource('abc', 'data:image/png;base64,iVBORw0KGgo=');
    expect(source).toMatchObject({
      fileName: 'linksnap-abc.png',
      mimeType: 'image/png',
    });
    expect(fileViewerKind(source!.mimeType, source!.fileName)).toBe('image');
    expect(generatedFileUrl(source!)).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('refuses an SVG or uploaded data URL instead of rendering it as HTML', () => {
    expect(qrViewerSource('abc', 'data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(qrViewerSource('abc', '<svg onload="alert(1)"/>')).toBeNull();
    expect(qrViewerSource('abc', 'https://example.com/evil.svg')).toBeNull();
    expect(fileViewerKind('image/svg+xml;charset=utf-8', 'linksnap-abc.svg')).toBe('file');
  });
});
