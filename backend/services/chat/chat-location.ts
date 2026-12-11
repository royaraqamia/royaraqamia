import { env } from '@/backend/config/env';
import type { ChatLocation, ChatLocationInput } from '@/shared/contracts/chat';

/**
 * The map a location card draws, and the place name it is captioned with
 * (ADR-0267).
 *
 * The provider is Geoapify: its free plan is the one map service that allows
 * commercial production use without a card (3,000 credits a day, one static map
 * is about four), which is what this deployment needs while it is small. The key
 * never leaves the server: the browser asks our own route for the image, and the
 * route asks Geoapify.
 *
 * Nothing here is stored: the point is in the message row, and the image is
 * drawn again on demand. A deleted message therefore takes its map with it, and
 * a deployment without a key still stores and shows the coordinates.
 */
export interface ChatLocationMap {
  bytes: Uint8Array;
  contentType: string;
}

export interface ChatLocationProvider {
  /** The place name for a point, in Arabic; null when the lookup fails. */
  describe(latitude: number, longitude: number): Promise<string | null>;
  /** A non-interactive map image with one marker on the point. */
  staticMap(latitude: number, longitude: number, zoom?: number): Promise<ChatLocationMap>;
}

const GEOAPIFY_BASE = 'https://api.geoapify.com';
/**
 * Two hundred pixels per inch is not the point: the card is drawn at twice its
 * CSS box, so a phone's retina screen shows a sharp map. The style is the plain
 * OpenStreetMap one, whose only required credit is OSM itself.
 */
const STATIC_MAP_WIDTH = 800;
const STATIC_MAP_HEIGHT = 400;
const STATIC_MAP_ZOOM = 16;
const MAP_TIMEOUT_MS = 8_000;
const LOOKUP_TIMEOUT_MS = 2_500;

/**
 * Five decimals is about a metre — the precision a shared pin has, and the one
 * the card's map is drawn at. A device that reports more is not more truthful.
 */
export function normalizeChatLocation(input: ChatLocationInput): ChatLocation {
  return {
    latitude: Number(input.latitude.toFixed(5)),
    longitude: Number(input.longitude.toFixed(5)),
    accuracy:
      input.accuracy === undefined || input.accuracy === null ? null : Math.round(input.accuracy),
    label: null,
  };
}

export function geoapifyStaticMapUrl(
  apiKey: string,
  latitude: number,
  longitude: number,
  zoom: number = STATIC_MAP_ZOOM
): string {
  const point = `lonlat:${longitude},${latitude}`;
  // The marker's own parameters are separated by `;`, which URLSearchParams
  // would escape along with the `:` it needs. The colour is the one solid
  // marker the free style offers and matches the site's primary.
  return (
    `${GEOAPIFY_BASE}/v1/staticmap?style=osm-carto` +
    `&width=${STATIC_MAP_WIDTH}&height=${STATIC_MAP_HEIGHT}` +
    `&center=${point}&zoom=${zoom}` +
    `&marker=${point};color:%23e11d48;size:large` +
    `&apiKey=${encodeURIComponent(apiKey)}`
  );
}

export function geoapifyReverseUrl(apiKey: string, latitude: number, longitude: number): string {
  return (
    `${GEOAPIFY_BASE}/v1/geocode/reverse?lat=${latitude}&lon=${longitude}` +
    `&lang=ar&limit=1&apiKey=${encodeURIComponent(apiKey)}`
  );
}

/**
 * The provider, or null when no key is configured. `fetchImpl` is injected by
 * the tests; production reads the platform's own `fetch`.
 */
export function createChatLocationProvider(
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {}
): ChatLocationProvider | null {
  const apiKey = options.apiKey ?? env.geoapifyApiKey;
  if (!apiKey) return null;
  const request = options.fetchImpl ?? fetch;

  return {
    async describe(latitude, longitude) {
      try {
        const response = await request(geoapifyReverseUrl(apiKey, latitude, longitude), {
          signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        });
        if (!response.ok) return null;
        const body = (await response.json()) as {
          features?: { properties?: { formatted?: unknown } }[];
        };
        const formatted = body.features?.[0]?.properties?.formatted;
        if (typeof formatted !== 'string') return null;
        const label = formatted.trim();
        return label ? label.slice(0, 200) : null;
      } catch {
        // A name is a courtesy, never a condition: the point is the message.
        return null;
      }
    },

    async staticMap(latitude, longitude, zoom = STATIC_MAP_ZOOM) {
      const response = await request(geoapifyStaticMapUrl(apiKey, latitude, longitude, zoom), {
        signal: AbortSignal.timeout(MAP_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`geoapify static map answered ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength === 0) throw new Error('geoapify static map answered nothing');
      return {
        bytes,
        contentType: response.headers.get('content-type') ?? 'image/png',
      };
    },
  };
}
