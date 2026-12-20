import { importDeck } from '@/backend/controllers/flashcards';
import { APKG_MAX_BYTES } from '@/backend/services/flashcards/apkg';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';

/**
 * One `.apkg` upload (ADR-0259, phase 5).
 *
 * The body is read with the package's own ceiling before it becomes a
 * `FormData`, so a file past it is refused without being held in memory. The
 * collection is parsed on the Node runtime: `node:zlib` inflates the zstd
 * member, and the SQLite file is read by the product's own reader.
 */
export const runtime = 'nodejs';

export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'multipart', telemetry: 'none' },
  {
    bodyMaxBytes: APKG_MAX_BYTES,
    handler: async ({ body }) => {
      const file = body.get('file');
      const deckId = body.get('deckId');
      if (!(file instanceof Blob) || typeof deckId !== 'string') {
        return jsonResult(400, {
          success: false,
          error: 'أرفق ملف Anki (.apkg) أولًا.',
        });
      }

      return importDeck({
        fileName: file instanceof File ? file.name : 'import.apkg',
        deckId,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
    },
  }
);
