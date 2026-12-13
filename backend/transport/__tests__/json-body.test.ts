import { describe, expect, it } from 'vitest';

import {
  CONTENT_BODY_MAX_BYTES,
  JSON_BODY_MAX_BYTES,
  JsonBodyTooLargeError,
  readJsonBytes,
  readJsonWithin,
} from '../json-body';

function body(text: string, contentLength?: number): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (contentLength !== undefined) headers['content-length'] = String(contentLength);
  return new Request('https://site.example/api/thing', { method: 'POST', headers, body: text });
}

describe('readJsonBytes', () => {
  it('reads a body inside the budget as it arrived', async () => {
    const bytes = await readJsonBytes(body('{"code":"COMP-2026-ABCDEFGH"}'), 1024);
    expect(new TextDecoder().decode(bytes)).toBe('{"code":"COMP-2026-ABCDEFGH"}');
  });

  it('refuses from the declared length alone, before reading', async () => {
    const request = body('{"a":1}', 200_000);
    await expect(readJsonBytes(request, 1024)).rejects.toBeInstanceOf(JsonBodyTooLargeError);
    expect(request.bodyUsed).toBe(false);
  });

  it('counts the stream when no length is declared', async () => {
    await expect(readJsonBytes(body('x'.repeat(200_000)), 1024)).rejects.toBeInstanceOf(
      JsonBodyTooLargeError
    );
  });

  it('accepts a body exactly at the budget', async () => {
    const text = JSON.stringify('x'.repeat(JSON_BODY_MAX_BYTES - 2));
    await expect(readJsonBytes(body(text), JSON_BODY_MAX_BYTES)).resolves.toHaveLength(
      JSON_BODY_MAX_BYTES
    );
  });
});

describe('readJsonWithin', () => {
  it('parses a body inside the budget', async () => {
    await expect(readJsonWithin(body('{"a":1}'), 1024)).resolves.toEqual({ a: 1 });
  });

  it('answers undefined for an empty body, like request.json()', async () => {
    await expect(readJsonWithin(body(''), 1024)).resolves.toBeUndefined();
    await expect(readJsonWithin(body('   '), 1024)).resolves.toBeUndefined();
  });

  it('leaves malformed JSON to the caller as a SyntaxError', async () => {
    await expect(readJsonWithin(body('{nope'), 1024)).rejects.toBeInstanceOf(SyntaxError);
  });

  it('has a content-write class above the default', () => {
    expect(CONTENT_BODY_MAX_BYTES).toBeGreaterThan(JSON_BODY_MAX_BYTES);
  });
});
