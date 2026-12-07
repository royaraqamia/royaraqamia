import { describe, expect, it } from 'vitest';

import { fileViewerKind } from '@/shared/contracts/file-viewer';
import { markdownImageSources, viewerItemFromImage } from '../viewer-item';

describe('viewerItemFromImage', () => {
  it('opens a raster picture through the image renderer', () => {
    const item = viewerItemFromImage({ url: '/media/صورة%201.webp', alt: 'غلاف' });
    expect(item.fileName).toBe('صورة 1.webp');
    expect(fileViewerKind(item.mimeType, item.fileName)).toBe('image');
  });

  it('keeps SVG and HTML out of the image renderer (issue #1852)', () => {
    for (const url of ['/media/logo.svg', '/media/page.html']) {
      const item = viewerItemFromImage({ url, alt: 'رسم' });
      expect(fileViewerKind(item.mimeType, item.fileName)).not.toBe('image');
    }
    expect(viewerItemFromImage({ url: '/media/logo.svg', alt: '' }).mimeType).toBe('image/svg+xml');
    expect(viewerItemFromImage({ url: '/media/page.html', alt: '' }).mimeType).toBe('text/html');
  });

  it('resolves the original URL when the viewer asks for bytes', async () => {
    const item = viewerItemFromImage({ url: 'https://example.test/a.png', alt: 'a' });
    await expect(item.resolveUrl()).resolves.toBe('https://example.test/a.png');
  });
});

describe('markdownImageSources', () => {
  it('scopes the gallery to one post: cover first, then its pictures', () => {
    expect(
      markdownImageSources(
        'نص\n\n![ثانية](/media/two.png)\n\n![ثالثة](/media/three.webp)',
        '/media/cover.webp',
        'غلاف'
      )
    ).toEqual([
      { url: '/media/cover.webp', alt: 'غلاف' },
      { url: '/media/two.png', alt: 'ثانية' },
      { url: '/media/three.webp', alt: 'ثالثة' },
    ]);
  });

  it('deduplicates a picture used as both cover and body image', () => {
    const sources = markdownImageSources('![غلاف](/media/cover.webp)', '/media/cover.webp');
    expect(sources).toHaveLength(1);
  });
});
