import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { logger } from '@/backend/shared/logger';
import { CHAT_ATTACHMENTS_BUCKET } from '@/shared/contracts/chat-constants';

/**
 * Derived PDF page pictures, cached beside the original in the private chat
 * attachment bucket.
 *
 * The path is keyed by the original attachment's storage path so a view is
 * always the derivative of one immutable object and the bucket's select policy
 * reads the same conversation id from the first folder. Only the server writes
 * the derived objects; a member reads a picture through the preview route,
 * which has already checked membership on their own session. The attachment
 * sweep treats a view as referenced while its original is referenced and
 * removes it once the original row is gone.
 */
export interface ChatPdfViewStorage {
  readPage(storagePath: string, page: number, rotation: number): Promise<Uint8Array | null>;
  readPageCount(storagePath: string): Promise<number | null>;
  writePage(
    storagePath: string,
    page: number,
    rotation: number,
    bytes: Uint8Array
  ): Promise<boolean>;
  writePageCount(storagePath: string, pages: number): Promise<boolean>;
  removeViews(storagePaths: string[]): Promise<void>;
}

export function pdfPreviewPagePath(storagePath: string, page: number, rotation: number): string {
  return `${storagePath}.view-p${page}-r${rotation}.png`;
}

export function pdfPreviewMetaPath(storagePath: string): string {
  return `${storagePath}.view.json`;
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash > 0 ? path.slice(0, slash) : '';
}

function leafOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(slash + 1) : path;
}

export function createChatPdfViewStorage(supabase: SupabaseClient<Database>): ChatPdfViewStorage {
  const storage = supabase.storage.from(CHAT_ATTACHMENTS_BUCKET);

  return {
    async readPage(storagePath, page, rotation) {
      const { data, error } = await storage.download(
        pdfPreviewPagePath(storagePath, page, rotation)
      );
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },

    async readPageCount(storagePath) {
      const { data, error } = await storage.download(pdfPreviewMetaPath(storagePath));
      if (error || !data) return null;
      try {
        const parsed = JSON.parse(await data.text()) as { pages?: unknown };
        const pages = Number(parsed.pages);
        return Number.isInteger(pages) && pages > 0 ? pages : null;
      } catch {
        return null;
      }
    },

    async writePage(storagePath, page, rotation, bytes) {
      const { error } = await storage.upload(
        pdfPreviewPagePath(storagePath, page, rotation),
        bytes,
        {
          contentType: 'image/png',
          cacheControl: '3600',
          upsert: true,
        }
      );
      if (error) {
        logger.warn('chat PDF view page cache write failed', {
          path: storagePath,
          page,
          cause: error.message,
        });
        return false;
      }
      return true;
    },

    async writePageCount(storagePath, pages) {
      const { error } = await storage.upload(
        pdfPreviewMetaPath(storagePath),
        new TextEncoder().encode(JSON.stringify({ pages })),
        {
          contentType: 'application/json',
          cacheControl: '3600',
          upsert: true,
        }
      );
      if (error) {
        logger.warn('chat PDF view metadata write failed', {
          path: storagePath,
          cause: error.message,
        });
        return false;
      }
      return true;
    },

    async removeViews(storagePaths) {
      const doomed: string[] = [];
      for (const storagePath of storagePaths) {
        const folder = folderOf(storagePath);
        const leaf = leafOf(storagePath);
        const { data, error } = await storage.list(folder, {
          limit: 1000,
          search: `${leaf}.view`,
        });
        if (error || !data) {
          if (error) {
            logger.warn('chat PDF view list failed', {
              path: storagePath,
              cause: error.message,
            });
          }
          continue;
        }
        for (const entry of data) {
          if (!entry.name.startsWith(`${leaf}.view`)) continue;
          doomed.push(folder ? `${folder}/${entry.name}` : entry.name);
        }
      }
      if (doomed.length === 0) return;

      const { error } = await storage.remove(doomed);
      if (error) {
        logger.warn('chat PDF view removal failed', {
          count: doomed.length,
          cause: error.message,
        });
      }
    },
  };
}
