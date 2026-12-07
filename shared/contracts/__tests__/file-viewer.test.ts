import { describe, expect, it } from 'vitest';

import { fileViewerKind, fileViewerLanguage } from '@/shared/contracts/file-viewer';

describe('fileViewerKind', () => {
  it('draws only raster images', () => {
    expect(fileViewerKind('image/png', 'shot.png')).toBe('image');
    expect(fileViewerKind('IMAGE/JPEG; charset=binary', 'shot.jpg')).toBe('image');
    expect(fileViewerKind('image/webp', 'shot.webp')).toBe('image');
    expect(fileViewerKind('image/heic', 'IMG_1.heic')).toBe('file');
  });

  it('never hands SVG or HTML to the image path', () => {
    expect(fileViewerKind('image/svg+xml', 'logo.svg')).toBe('file');
    expect(fileViewerKind('image/svg+xml;charset=utf-8', 'logo.svg')).toBe('file');
    expect(fileViewerKind('text/html', 'logo.svg')).toBe('code');
    expect(fileViewerKind('text/html', 'page.html')).toBe('code');
  });

  it('routes media, documents and code to their own renderers', () => {
    expect(fileViewerKind('audio/wav', 'note.wav')).toBe('audio');
    expect(fileViewerKind('video/mp4', 'clip.mp4')).toBe('video');
    expect(fileViewerKind('application/pdf', 'report.pdf')).toBe('pdf');
    expect(
      fileViewerKind(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'memo.docx'
      )
    ).toBe('document');
    expect(fileViewerKind('application/json', 'data.json')).toBe('code');
    expect(fileViewerKind('text/csv;charset=utf-8', 'spendtrack.csv')).toBe('code');
    expect(fileViewerKind('application/octet-stream', 'spendtrack.csv')).toBe('code');
    expect(fileViewerKind('application/octet-stream', 'main.ts')).toBe('code');
    expect(fileViewerKind('application/octet-stream', 'archive.zip')).toBe('file');
  });
});

describe('fileViewerLanguage', () => {
  it('names only a colour hint, never a script', () => {
    expect(fileViewerLanguage('main.ts', 'text/plain')).toBe('typescript');
    expect(fileViewerLanguage('data.json', 'application/json')).toBe('json');
    expect(fileViewerLanguage('README', 'text/plain')).toBeNull();
    expect(fileViewerLanguage('attack.svg', 'image/svg+xml')).toBeNull();
  });
});
