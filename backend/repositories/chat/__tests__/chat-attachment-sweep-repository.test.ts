import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createChatAttachmentSweepRepository } from '@/backend/repositories/chat/chat-attachment-sweep-repository';

/**
 * A PostgREST-shaped fake for the two referenced-path reads. `listReferencedPaths`
 * pages both tables until a short page, so each table answers with one short page.
 */
function makeClient(pages: Record<string, unknown[]>) {
  const tables: string[] = [];
  const client = {
    from: vi.fn((table: string) => {
      tables.push(table);
      return {
        select: () => ({
          range: async () => ({ data: pages[table] ?? [], error: null }),
        }),
      };
    }),
    // The constructor only names the bucket; this test reads paths, never bytes.
    storage: { from: () => ({}) },
  } as unknown as SupabaseClient;

  return { client, tables };
}

describe('ChatAttachmentSweepRepository.listReferencedPaths', () => {
  it('claims a live draft’s staged file as well as a sent attachment', async () => {
    const { client, tables } = makeClient({
      chat_attachments: [{ storage_path: 'c-1/u-1/sent.pdf' }],
      composer_drafts: [
        {
          attachments: [
            { storagePath: 'c-1/u-2/staged.png', fileName: 'a.png', mimeType: 'image/png' },
            { storagePath: 'c-1/u-2/staged.pdf', fileName: 'a.pdf', mimeType: 'application/pdf' },
          ],
        },
      ],
    });

    const paths = await createChatAttachmentSweepRepository(client).listReferencedPaths();

    expect([...paths].sort()).toEqual([
      'c-1/u-1/sent.pdf',
      'c-1/u-2/staged.pdf',
      'c-1/u-2/staged.png',
    ]);
    expect(tables).toContain('chat_attachments');
    expect(tables).toContain('composer_drafts');
  });

  it('ignores a draft row with no files', async () => {
    const { client } = makeClient({
      chat_attachments: [],
      composer_drafts: [{ attachments: [] }, { attachments: null }],
    });

    const paths = await createChatAttachmentSweepRepository(client).listReferencedPaths();

    expect([...paths]).toEqual([]);
  });
});
