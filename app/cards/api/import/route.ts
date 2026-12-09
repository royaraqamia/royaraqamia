import { NextRequest } from 'next/server';

import { importDeck } from '@/backend/controllers/flashcards';
import { APKG_MAX_BYTES } from '@/backend/services/flashcards/apkg';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { MultipartTooLargeError, readMultipartWithin } from '@/backend/transport/multipart';

/**
 * One `.apkg` upload (ADR-0259, phase 5).
 *
 * The body is read with the package's own ceiling before it becomes a
 * `FormData`, so a file past it is refused without being held in memory. The
 * collection is parsed on the Node runtime: `node:zlib` inflates the zstd
 * member, and the SQLite file is read by the product's own reader.
 */
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await readMultipartWithin(req, APKG_MAX_BYTES);
  } catch (error) {
    if (error instanceof MultipartTooLargeError) {
      return toNextResponse(
        jsonResult(413, {
          success: false,
          error: 'الملف أكبر من الحد المسموح (20 ميغابايت).',
        })
      );
    }
    return toNextResponse(jsonResult(400, { success: false, error: 'تعذّر قراءة الملف.' }));
  }

  const file = form.get('file');
  const deckId = form.get('deckId');
  if (!(file instanceof Blob) || typeof deckId !== 'string') {
    return toNextResponse(
      jsonResult(400, { success: false, error: 'أرفق ملف Anki (.apkg) أولًا.' })
    );
  }

  return toNextResponse(
    await importDeck({
      fileName: file instanceof File ? file.name : 'import.apkg',
      deckId,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })
  );
}
