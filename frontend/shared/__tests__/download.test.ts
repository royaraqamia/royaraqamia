import { afterEach, describe, expect, it, vi } from 'vitest';

import { hasNativeFileSaver, saveDownload } from '../download';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (globalThis as { RoyShellFile?: unknown }).RoyShellFile;
  delete (globalThis as { __royaFileCallback?: unknown }).__royaFileCallback;
});

describe('saveDownload', () => {
  it('clicks a download anchor in the browser without navigating the document', async () => {
    const clicks: string[] = [];
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = createElement(tag);
      if (tag === 'a') {
        const anchor = element as HTMLAnchorElement;
        anchor.click = () => clicks.push(`${anchor.download}:${anchor.href}`);
      }
      return element;
    }) as typeof document.createElement);

    await saveDownload({ url: 'https://cdn.test/file.pdf', fileName: 'report.pdf' });

    expect(clicks).toEqual(['report.pdf:https://cdn.test/file.pdf']);
    expect(hasNativeFileSaver()).toBe(false);
  });

  it('uses the native shell saver for a signed URL', async () => {
    const call = vi.fn((id: string, method: string, payload: string) => {
      expect(method).toBe('save');
      expect(JSON.parse(payload)).toMatchObject({
        url: 'https://cdn.test/clip.wav',
        fileName: 'voice-note.wav',
      });
      (
        globalThis as { __royaFileCallback?: (id: string, raw: string) => void }
      ).__royaFileCallback?.(id, JSON.stringify({ ok: true }));
    });
    vi.stubGlobal('RoyShellFile', { call });
    expect(hasNativeFileSaver()).toBe(true);

    await saveDownload({
      url: 'https://cdn.test/clip.wav',
      fileName: 'voice-note.wav',
      mimeType: 'audio/wav',
    });

    expect(call).toHaveBeenCalledTimes(1);
  });

  it('rejects when the native saver refuses or reports an error', async () => {
    vi.stubGlobal('RoyShellFile', {
      call: (id: string) => {
        (
          globalThis as { __royaFileCallback?: (id: string, raw: string) => void }
        ).__royaFileCallback?.(id, JSON.stringify({ ok: false, error: 'failed' }));
      },
    });

    await expect(
      saveDownload({ url: 'https://cdn.test/clip.wav', fileName: 'voice-note.wav' })
    ).rejects.toThrow('failed');
  });
});
