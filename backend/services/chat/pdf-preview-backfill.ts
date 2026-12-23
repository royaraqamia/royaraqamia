import type { ChatAttachmentStorage } from '@/backend/repositories/chat/chat-attachment-storage';
import type { ChatPdfViewStorage } from '@/backend/repositories/chat/chat-pdf-view-storage';
import type { ChatPdfBackfillRepository } from '@/backend/repositories/chat/chat-pdf-backfill-repository';
import { logger } from '@/backend/shared/logger';
import {
  PDF_PREVIEW_CACHE_PAGES_MAX,
  renderPdfPagesPreview,
  type PdfPagesPreview,
} from '@/backend/services/chat/pdf-preview';

/** Files one cron call may normalize before handing the rest to the next run. */
export const PDF_PREVIEW_BACKFILL_FILE_LIMIT = 3;
export const PDF_PREVIEW_BACKFILL_PAGE_SIZE = 50;
export const PDF_PREVIEW_BACKFILL_SCAN_LIMIT = 200;
export const PDF_PREVIEW_BACKFILL_TIME_MS = 20_000;

export interface PdfPreviewBackfillResult {
  scanned: number;
  cachedFiles: number;
  skipped: number;
  failed: number;
  pagesCached: number;
  /** False when the per-run file/time cap left unchecked attachments behind. */
  complete: boolean;
}

export interface PdfPreviewBackfillDeps {
  repository: ChatPdfBackfillRepository;
  originals: Pick<ChatAttachmentStorage, 'download'>;
  views: ChatPdfViewStorage;
  render?: (bytes: Uint8Array) => Promise<PdfPagesPreview>;
  now?: () => number;
  maxFiles?: number;
  timeMs?: number;
}

/**
 * Renders the cacheable first pages of existing PDF attachments into the
 * private view bucket, so a member opening an old document hits the ready
 * page pictures rather than paying the parse and raster cost on their first
 * view. Every run is bounded by files, rows and wall time; new uploads are
 * cached lazily by the preview route instead.
 */
export class PdfPreviewBackfillService {
  private readonly render: (bytes: Uint8Array) => Promise<PdfPagesPreview>;
  private readonly now: () => number;
  private readonly maxFiles: number;
  private readonly timeMs: number;

  constructor(private readonly deps: PdfPreviewBackfillDeps) {
    this.render = deps.render ?? ((bytes) => renderPdfPagesPreview(bytes));
    this.now = deps.now ?? Date.now;
    this.maxFiles = deps.maxFiles ?? PDF_PREVIEW_BACKFILL_FILE_LIMIT;
    this.timeMs = deps.timeMs ?? PDF_PREVIEW_BACKFILL_TIME_MS;
  }

  async run(): Promise<PdfPreviewBackfillResult> {
    const started = this.now();
    const result: PdfPreviewBackfillResult = {
      scanned: 0,
      cachedFiles: 0,
      skipped: 0,
      failed: 0,
      pagesCached: 0,
      complete: false,
    };

    let afterId: string | null = null;
    while (result.scanned < PDF_PREVIEW_BACKFILL_SCAN_LIMIT) {
      if (this.now() - started >= this.timeMs) return result;
      if (result.cachedFiles >= this.maxFiles) return result;

      const page = await this.deps.repository.listPdfAttachments(
        afterId,
        PDF_PREVIEW_BACKFILL_PAGE_SIZE
      );
      if (page.rows.length === 0) {
        result.complete = true;
        return result;
      }

      for (const row of page.rows) {
        if (result.scanned >= PDF_PREVIEW_BACKFILL_SCAN_LIMIT) return result;
        if (this.now() - started >= this.timeMs) return result;
        if (result.cachedFiles >= this.maxFiles) return result;
        result.scanned += 1;

        let alreadyCached: number | null;
        try {
          alreadyCached = await this.deps.views.readPageCount(row.storagePath);
        } catch {
          alreadyCached = null;
        }
        if (alreadyCached !== null) {
          result.skipped += 1;
          continue;
        }

        try {
          const bytes = await this.deps.originals.download(row.storagePath);
          if (!bytes) {
            result.failed += 1;
            continue;
          }
          const rendered = await this.render(bytes);
          let wrote = true;
          for (const file of rendered.files) {
            if (file.page > PDF_PREVIEW_CACHE_PAGES_MAX) continue;
            const ok = await this.deps.views.writePage(row.storagePath, file.page, 0, file.bytes);
            if (ok) result.pagesCached += 1;
            else wrote = false;
          }
          await this.deps.views.writePageCount(row.storagePath, rendered.pages);
          if (wrote) result.cachedFiles += 1;
          else result.failed += 1;
        } catch (error) {
          result.failed += 1;
          logger.warn('PDF view backfill could not cache an attachment', {
            path: row.storagePath,
            cause: error instanceof Error ? error.message : String(error),
          });
        }
      }

      afterId = page.rows.at(-1)?.id ?? afterId;
      if (page.complete) {
        result.complete = true;
        return result;
      }
    }
    return result;
  }
}
