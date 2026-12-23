import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';

/**
 * The PDF attachments the view backfill walks, oldest first by id.
 *
 * Only the id and storage path are read: the backfill already renders and
 * writes the derived pages under the same path, and the row's metadata is not
 * needed to tell whether a view exists (the view bucket's sidecar knows).
 */
export interface PdfBackfillAttachment {
  id: string;
  storagePath: string;
}

export interface PdfBackfillPage {
  rows: PdfBackfillAttachment[];
  complete: boolean;
}

export interface ChatPdfBackfillRepository {
  listPdfAttachments(afterId: string | null, limit: number): Promise<PdfBackfillPage>;
}

const SELECT = 'id, storage_path';

export function createChatPdfBackfillRepository(
  supabase: SupabaseClient<Database>
): ChatPdfBackfillRepository {
  return {
    async listPdfAttachments(afterId, limit) {
      let query = supabase
        .from('chat_attachments')
        .select(SELECT)
        .eq('mime_type', 'application/pdf')
        .order('id', { ascending: true })
        .limit(limit);
      if (afterId) query = query.gt('id', afterId);

      const { data, error } = await query;
      if (error) throw repositoryFailure('chat.pdfBackfill.list', error);
      const rows = (data ?? []).map((row) => ({
        id: row.id,
        storagePath: row.storage_path,
      }));
      return { rows, complete: rows.length < limit };
    },
  };
}
