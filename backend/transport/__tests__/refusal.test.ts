import { describe, expect, it } from 'vitest';

import { HTTP_REFUSAL_COPY } from '@/backend/transport/refusal-copy';
import { forbidden, rateLimited, unauthorized } from '@/backend/transport/refusal';

/**
 * The refusal envelope (#2360). Before this module the transport's own 401 and
 * 403 defaults were byte-identical, so the only difference a client could read
 * was the status code; these pin the two apart and pin the cache posture.
 */
describe('refusal envelope', () => {
  it('tells 401 from 403 in the body, not only in the status', () => {
    const signedOut = unauthorized();
    const notAllowed = forbidden();

    expect(signedOut.status).toBe(401);
    expect(notAllowed.status).toBe(403);
    expect(signedOut.body.code).not.toBe(notAllowed.body.code);
    expect(signedOut.body.error).not.toBe(notAllowed.body.error);
  });

  it('answers in one shape: success false, a code and the sentence', () => {
    expect(unauthorized().body).toEqual({
      success: false,
      code: 'unauthorized',
      error: HTTP_REFUSAL_COPY.unauthorized,
    });
    expect(forbidden().body).toEqual({
      success: false,
      code: 'forbidden',
      error: HTTP_REFUSAL_COPY.forbidden,
    });
  });

  it('marks every refusal no-store', () => {
    for (const refusal of [unauthorized(), forbidden(), rateLimited('حاول لاحقاً')]) {
      expect(refusal.headers).toMatchObject({ 'Cache-Control': 'no-store' });
    }
  });

  it('carries the route’s own code when it has one', () => {
    expect(unauthorized({ code: 'session_expired' }).body).toMatchObject({
      code: 'session_expired',
      error: HTTP_REFUSAL_COPY.unauthorized,
    });
  });

  it('gives a forged request its own sentence under the same status', () => {
    const forged = forbidden({ code: 'cross_origin' });

    expect(forged.status).toBe(403);
    expect(forged.body.error).toBe(HTTP_REFUSAL_COPY.crossOrigin);
  });

  it('keeps a contract field the caller’s result type carries', () => {
    expect(forbidden({ extra: { state: 'not_following' } }).body).toEqual({
      state: 'not_following',
      success: false,
      code: 'forbidden',
      error: HTTP_REFUSAL_COPY.forbidden,
    });
  });

  it('does not let a contract field shadow the envelope', () => {
    const body = forbidden({ extra: { success: true, code: 'ok', error: 'ok' } }).body;

    expect(body).toMatchObject({ success: false, code: 'forbidden' });
    expect(body.error).toBe(HTTP_REFUSAL_COPY.forbidden);
  });

  it('answers the ceiling with the same envelope and the route’s sentence', () => {
    const limited = rateLimited('تجاوزت الحد. حاول لاحقاً.');

    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      success: false,
      code: 'rate_limited',
      error: 'تجاوزت الحد. حاول لاحقاً.',
    });
  });
});
