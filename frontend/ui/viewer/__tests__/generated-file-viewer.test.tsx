import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
    const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });

  it('opens a generated QR as a zoomable picture', async () => {
    render(<GeneratedFileViewer file={qr} onClose={vi.fn()} />);

    const viewer = await screen.findByRole('dialog', { name: 'linksnap-abc.png' });
    const picture = within(viewer).getByRole('img', { name: 'linksnap-abc.png' });
    expect(picture).toHaveAttribute('src', qr.url);
    // The stage owns the fingers: the browser's own pinch must not zoom the
    // page instead of the picture.
    expect(picture.parentElement).toHaveClass('touch-none');
    const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'تكبير' }));
    await waitFor(() => expect(picture.style.transform).toContain('scale('));
  });

  it('puts a picture away when it is dragged down', async () => {
    const onClose = vi.fn();
    render(<GeneratedFileViewer file={qr} onClose={onClose} />);

    const viewer = await screen.findByRole('dialog', { name: 'linksnap-abc.png' });
    const stage = within(viewer).getByRole('img', { name: 'linksnap-abc.png' }).parentElement!;

    fireEvent.touchStart(stage, {
      touches: [{ clientX: 120, clientY: 120 }],
      changedTouches: [{ clientX: 120, clientY: 120 }],
    });
    fireEvent.touchMove(stage, {
      touches: [{ clientX: 120, clientY: 340 }],
      changedTouches: [{ clientX: 120, clientY: 340 }],
    });
    fireEvent.touchEnd(stage, { touches: [], changedTouches: [{ clientX: 120, clientY: 340 }] });

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
