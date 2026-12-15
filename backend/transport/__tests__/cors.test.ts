import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';

import {
  BUNDLED_ALLOWED_HEADERS,
  bundledPreflight,
  withBundledCors,
} from '@/backend/transport/cors';
import { BUNDLED_ORIGIN } from '@/shared/contracts/app-native';

function request(headers: Record<string, string> = {}, method = 'GET'): Request {
  return new Request('https://royaraqamia.com/api/chats', { method, headers });
}

describe('bundled CORS', () => {
  it('lets the bundle read any answer, not only the three phase-3 reads', () => {
    const response = withBundledCors(
      request({ origin: BUNDLED_ORIGIN }),
      NextResponse.json({ ok: true })
    );

    expect(response.headers.get('access-control-allow-origin')).toBe(BUNDLED_ORIGIN);
    expect(response.headers.get('vary')).toContain('Origin');
  });

  it('leaves an answer to the site, or to anyone else, untouched', () => {
    for (const origin of [null, 'https://royaraqamia.com', 'https://localhost.evil.test']) {
      const headers: Record<string, string> = {};
      if (origin !== null) headers.origin = origin;
      const response = withBundledCors(request(headers), NextResponse.json({ ok: true }));
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(response.headers.get('vary')).toBeNull();
    }
  });

  it('appends to an existing Vary instead of replacing it', () => {
    const response = NextResponse.json({ ok: true }, { headers: { Vary: 'RSC' } });
    withBundledCors(request({ origin: BUNDLED_ORIGIN }), response);

    expect(response.headers.get('vary')).toBe('RSC, Origin');
  });

  it('answers a bundled preflight before any route runs', () => {
    const response = bundledPreflight(request({ origin: BUNDLED_ORIGIN }, 'OPTIONS'));

    expect(response?.status).toBe(204);
    expect(response?.headers.get('access-control-allow-origin')).toBe(BUNDLED_ORIGIN);
    expect(response?.headers.get('access-control-allow-methods')).toContain('POST');
    expect(response?.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(response?.headers.get('access-control-allow-headers')).toContain('content-type');
    expect(response?.headers.get('access-control-allow-headers')).toContain('last-event-id');
    expect(response?.headers.get('vary')).toContain('Origin');
  });

  it('does not answer a preflight from another origin, or a normal request', () => {
    expect(bundledPreflight(request({ origin: 'https://royaraqamia.com' }, 'OPTIONS'))).toBeNull();
    expect(bundledPreflight(request({ origin: BUNDLED_ORIGIN }, 'GET'))).toBeNull();
  });

  it('keeps the allowlist closed: no wildcard and no credentials', () => {
    const response = bundledPreflight(request({ origin: BUNDLED_ORIGIN }, 'OPTIONS'));
    expect(response?.headers.get('access-control-allow-origin')).not.toBe('*');
    expect(response?.headers.get('access-control-allow-credentials')).toBeNull();
    expect(BUNDLED_ALLOWED_HEADERS).not.toContain('*');
  });
});
