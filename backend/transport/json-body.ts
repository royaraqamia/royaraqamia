import { declaredTooLarge } from '@/backend/transport/multipart';

/**
 * A JSON body read with a ceiling, before it becomes an object (#2101).
 *
 * The multipart half of this seam has owned its ceiling since ADR-0189: it
 * refuses by the bytes about to be held, because a body the edge admits is
 * resident before any controller sees it. A JSON route did not have that
 * reader, so `await request.json()` buffered whatever arrived — up to Next's
 * proxy default — before the schema, the ceiling or Turnstile ran. This module
 * is the same decision for JSON, and the descriptor
 * (`backend/transport/route.ts`) is the only caller that should need it.
 *
 * The declared `Content-Length` answers first, then the stream is counted and
 * cancelled at the first byte over the budget, so a client that sends no
 * length cannot walk past it either. Only after that is the body parsed.
 */

/** The default for an ordinary JSON route: a form, a beacon, a small write. */
export const JSON_BODY_MAX_BYTES = 256 * 1024;

/** A content write that carries prose (a comment, a post draft) rather than a code. */
export const CONTENT_BODY_MAX_BYTES = 1024 * 1024;

export class JsonBodyTooLargeError extends Error {
  constructor(readonly limitBytes: number) {
    super('json body exceeds its budget');
    this.name = 'JsonBodyTooLargeError';
  }
}

/**
 * The body's bytes, or `JsonBodyTooLargeError` before the extra bytes are held.
 * The caller owns the decode and parse step; this function owns the ceiling,
 * which is the part that has to be true on every runtime.
 */
export async function readJsonBytes(
  request: Request,
  limitBytes: number
): Promise<Uint8Array<ArrayBuffer>> {
  if (declaredTooLarge(request.headers.get('content-length'), limitBytes)) {
    throw new JsonBodyTooLargeError(limitBytes);
  }

  if (!request.body) return new Uint8Array();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limitBytes) {
        await reader.cancel().catch(() => undefined);
        throw new JsonBodyTooLargeError(limitBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The parsed body, bounded by `limitBytes`.
 *
 * `undefined` for an empty body, because that is what `request.json()` refused
 * to parse and every route already treats a missing body as "nothing was sent".
 * Malformed JSON throws `SyntaxError`, which the seam turns into a null body so
 * the route's own schema answers the 400 — the behaviour every route had with
 * `.catch(() => ({}))`.
 */
export async function readJsonWithin(
  request: Request,
  limitBytes: number = JSON_BODY_MAX_BYTES
): Promise<unknown> {
  const bytes = await readJsonBytes(request, limitBytes);
  if (bytes.byteLength === 0) return undefined;

  const text = new TextDecoder().decode(bytes);
  if (text.trim() === '') return undefined;
  return JSON.parse(text);
}
