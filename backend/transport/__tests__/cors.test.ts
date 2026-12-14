import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';

import { withBundledOrigin } from '@/backend/transport/cors';
import { BUNDLED_ORIGIN } from '@/shared/contracts/app-native';

describe('withBundledOrigin', () => {
  it('lets the bundle read a public answer', () => {
    const response = withBundledOrigin(NextResponse.json({ ok: true }), BUNDLED_ORIGIN);

    expect(response.headers.get('access-control-allow-origin')).toBe(BUNDLED_ORIGIN);
    expect(response.headers.get('vary')).toContain('Origin');
  });

  it('leaves an answer to the site, or to anyone else, untouched', () => {
    for (const origin of [null, 'https://royaraqamia.com', 'https://localhost.evil.test']) {
      const response = withBundledOrigin(NextResponse.json({ ok: true }), origin);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
  });
});
