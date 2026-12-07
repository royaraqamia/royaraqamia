import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { fileViewerKind } from '@/shared/contracts/file-viewer';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import {
  GeneratedFileViewer,
  generatedFileItem,
  generatedFileUrl,
  type GeneratedFileSource,
} from '../generated-file-viewer';

const csv: GeneratedFileSource = {
  id: 'spendtrack-csv',
  fileName: 'spendtrack.csv',
  mimeType: 'text/csv;charset=utf-8',
  content: 'date,amount\n2026-12-07,12.50\n',
};

const qr: GeneratedFileSource = {
  id: 'linksnap-qr:abc',
  fileName: 'linksnap-abc.png',
  mimeType: 'image/png',
  url: 'data:image/png;base64,iVBORw0KGgo=',
};

describe('generatedFileItem', () => {
  it('resolves generated text as an in-memory data URL, never a device file', async () => {
    expect(generatedFileUrl(csv)).toContain('data:text/csv;charset=utf-8,');
    const item = generatedFileItem(csv);
    expect(fileViewerKind(item.mimeType, item.fileName)).toBe('code');
    expect(await item.resolveUrl()).toContain('date%2Camount');
  });

  it('keeps a locally generated raster on the image path', () => {
    const item = generatedFileItem(qr);
    expect(fileViewerKind(item.mimeType, item.fileName)).toBe('image');
    expect(fileViewerKind('image/svg+xml;charset=utf-8', 'linksnap-abc.svg')).toBe('file');
  });
});

describe('GeneratedFileViewer', () => {
  it('opens a CSV export as code in the shared reader', async () => {
    render(<GeneratedFileViewer file={csv} onClose={vi.fn()} />);

    const viewer = await screen.findByRole('dialog', { name: 'spendtrack.csv' });
    expect(await within(viewer).findByText(/date,amount/)).toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });

  it('opens a generated QR as a zoomable picture', async () => {
    render(<GeneratedFileViewer file={qr} onClose={vi.fn()} />);

    const viewer = await screen.findByRole('dialog', { name: 'linksnap-abc.png' });
    expect(within(viewer).getByRole('img', { name: 'linksnap-abc.png' })).toHaveAttribute(
      'src',
      qr.url
    );
    expect(within(viewer).getByRole('button', { name: 'تكبير' })).toBeInTheDocument();
  });
});
