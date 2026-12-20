import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { FileViewer } from '../file-viewer';

function picture(id: string): FileViewerItem {
  return {
    id,
    fileName: `${id}.png`,
    mimeType: 'image/png',
    byteSize: 100,
    resolveUrl: async () => `data:image/png;base64,${id}`,
  };
}

describe('FileViewer gallery keys', () => {
  it('leaves arrow keys inside the viewer fields to that field', async () => {
    const onIndexChange = vi.fn();
    render(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={[picture('one'), picture('two')]}
        index={0}
        onIndexChange={onIndexChange}
      />
    );
    await waitFor(() => expect(screen.getByRole('img', { name: 'one.png' })).toBeInTheDocument());

    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowLeft', bubbles: true });
    expect(onIndexChange).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    field.remove();
  });

  it('keeps RTL paging on the keyboard: left goes next, right goes previous', async () => {
    const onIndexChange = vi.fn();
    render(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={[picture('one'), picture('two'), picture('three')]}
        index={1}
        onIndexChange={onIndexChange}
      />
    );
    await waitFor(() => expect(screen.getByRole('img', { name: 'two.png' })).toBeInTheDocument());

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onIndexChange).toHaveBeenLastCalledWith(0);
  });
});
