import { describe, expect, it, vi } from 'vitest';

import {
  createChatLocationProvider,
  geoapifyLabel,
  geoapifyReverseUrl,
  geoapifyStaticMapUrl,
  normalizeChatLocation,
} from '@/backend/services/chat/chat-location';

describe('normalizeChatLocation', () => {
  it('rounds the point to a metre and rounds the claimed radius', () => {
    expect(
      normalizeChatLocation({ latitude: 33.513807, longitude: 36.276528, accuracy: 12.4 })
    ).toEqual({ latitude: 33.51381, longitude: 36.27653, accuracy: 12, label: null });
  });

  it('keeps an absent radius absent', () => {
    expect(normalizeChatLocation({ latitude: 1, longitude: 2 }).accuracy).toBeNull();
  });
});

describe('geoapify urls', () => {
  it('asks for a marked static map of the point', () => {
    const url = geoapifyStaticMapUrl('key-1', 33.51381, 36.27653);

    expect(url).toContain('style=osm-carto');
    expect(url).toContain('center=lonlat:36.27653,33.51381');
    expect(url).toContain('marker=lonlat:36.27653,33.51381');
    expect(url).toContain('zoom=16');
    expect(url).toContain('apiKey=key-1');
  });

  it('asks the reverse geocoder in Arabic', () => {
    const url = geoapifyReverseUrl('key-1', 33.51381, 36.27653);

    expect(url).toContain('/v1/geocode/reverse?lat=33.51381&lon=36.27653');
    expect(url).toContain('lang=ar');
  });
});

describe('createChatLocationProvider', () => {
  it('is null without a key, so the card draws coordinates only', () => {
    expect(createChatLocationProvider({ apiKey: '' })).toBeNull();
  });

  it('builds a clean Arabic line from the address fields', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  address_line1: 'حاجان للتسوق، شارع الشيخ طه',
                  city: 'حلب',
                  // The Latin district and the provider's own formatted order
                  // are what the card used to show.
                  district: 'Boustan al-Pasha district',
                  formatted: 'حاجان للتسوق, شارع الشيخ طه, Boustan al- Pasha district ,حلب, سوريا',
                },
              },
            ],
          }),
          { status: 200 }
        )
    );
    const provider = createChatLocationProvider({ apiKey: 'key-1', fetchImpl });

    await expect(provider?.describe(33.5, 36.2)).resolves.toBe('حاجان للتسوق، شارع الشيخ طه، حلب');
  });

  it('falls back to the formatted sentence when no address field exists', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ features: [{ properties: { formatted: ' دمشق، سوريا ' } }] }),
          { status: 200 }
        )
    );
    const provider = createChatLocationProvider({ apiKey: 'key-1', fetchImpl });

    await expect(provider?.describe(33.5, 36.2)).resolves.toBe('دمشق، سوريا');
  });

  it('prefers the street then the place when there is no address line', () => {
    expect(geoapifyLabel({ street: 'شارع بغداد', city: 'دمشق' })).toBe('شارع بغداد، دمشق');
    expect(geoapifyLabel({ name: 'الجامع الأموي', city: 'دمشق' })).toBe('الجامع الأموي، دمشق');
    expect(geoapifyLabel({})).toBeNull();
  });

  it('answers null for a failed lookup instead of failing the send', async () => {
    const provider = createChatLocationProvider({
      apiKey: 'key-1',
      fetchImpl: vi.fn(async () => new Response('nope', { status: 500 })),
    });

    await expect(provider?.describe(33.5, 36.2)).resolves.toBeNull();
  });

  it('returns the image bytes and its type', async () => {
    const provider = createChatLocationProvider({
      apiKey: 'key-1',
      fetchImpl: vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          })
      ),
    });

    const map = await provider?.staticMap(33.5, 36.2);
    expect(map?.contentType).toBe('image/png');
    expect(Array.from(map?.bytes ?? [])).toEqual([1, 2, 3]);
  });

  it('throws when the map provider refuses', async () => {
    const provider = createChatLocationProvider({
      apiKey: 'key-1',
      fetchImpl: vi.fn(async () => new Response('no', { status: 429 })),
    });

    await expect(provider?.staticMap(33.5, 36.2)).rejects.toThrow('429');
  });
});
