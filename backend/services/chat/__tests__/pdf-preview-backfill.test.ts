import { describe, expect, it, vi } from 'vitest';

import type { ChatPdfBackfillRepository } from '@/backend/repositories/chat/chat-pdf-backfill-repository';
import type { ChatPdfViewStorage } from '@/backend/repositories/chat/chat-pdf-view-storage';
import { PdfPreviewBackfillService } from '@/backend/services/chat/pdf-preview-backfill';

const row = (id: string) => ({ id, storagePath: `c-1/${id}/file.pdf` });

function fixture(
  options: { rows?: ReturnType<typeof row>[]; cached?: Set<string>; maxFiles?: number } = {}
) {
  const rows = options.rows ?? [row('a-1'), row('a-2')];
  const cached = options.cached ?? new Set<string>();
  const repo: ChatPdfBackfillRepository = {
    listPdfAttachments: vi.fn(async (afterId: string | null, limit: number) => {
      const start = afterId ? rows.findIndex((entry) => entry.id === afterId) + 1 : 0;
      const page = rows.slice(start, start + limit);
      return { rows: page, complete: start + page.length >= rows.length };
    }),
  };
  const download = vi.fn(async (path: string): Promise<Uint8Array | null> =>
    new TextEncoder().encode(path)
  );
  const views: ChatPdfViewStorage = {
    readPage: vi.fn(async () => null),
    readPageCount: vi.fn(async (path: string) => (cached.has(path) ? 2 : null)),
    writePage: vi.fn(async () => true),
    writePageCount: vi.fn(async () => true),
    removeViews: vi.fn(async () => undefined),
  };
  const render = vi.fn(async () => ({
    pages: 2,
    files: [
      { page: 1, bytes: new Uint8Array([1]) },
      { page: 2, bytes: new Uint8Array([2]) },
    ],
  }));
  const service = new PdfPreviewBackfillService({
    repository: repo,
    originals: { download },
    views,
    render,
    now: () => 0,
    ...(options.maxFiles ? { maxFiles: options.maxFiles } : {}),
  });
  return { service, repo, download, views, render };
}

describe('PdfPreviewBackfillService', () => {
  it('skips cached attachments and caches the rest under the view storage', async () => {
    const { service, download, views, render } = fixture({ cached: new Set(['c-1/a-1/file.pdf']) });

    const result = await service.run();

    expect(result).toMatchObject({
      scanned: 2,
      cachedFiles: 1,
      skipped: 1,
      failed: 0,
      pagesCached: 2,
      complete: true,
    });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith('c-1/a-2/file.pdf');
    expect(render).toHaveBeenCalledTimes(1);
    expect(views.writePage).toHaveBeenCalledWith('c-1/a-2/file.pdf', 1, 0, new Uint8Array([1]));
    expect(views.writePageCount).toHaveBeenCalledWith('c-1/a-2/file.pdf', 2);
  });

  it('stops at the per-run file budget and reports the remainder as incomplete', async () => {
    const { service } = fixture({
      rows: [row('a-1'), row('a-2'), row('a-3')],
      maxFiles: 2,
    });

    const result = await service.run();

    expect(result.cachedFiles).toBe(2);
    expect(result.complete).toBe(false);
  });

  it('counts a failed download without stopping the run', async () => {
    const { service, download, views } = fixture({ rows: [row('a-1'), row('a-2')] });
    download.mockResolvedValueOnce(null);

    const result = await service.run();

    expect(result.failed).toBe(1);
    expect(result.cachedFiles).toBe(1);
    expect(result.complete).toBe(true);
    expect(views.writePageCount).toHaveBeenCalledTimes(1);
  });
});
