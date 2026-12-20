import { grantKeyboardRewrite } from '@/backend/controllers/keyboard-rewrite';
import { defineRoute } from '@/backend/transport/route';

/**
 * Consent, on the signed-in web session only (ADR-0220 decision 4).
 *
 * This route mints a short-lived rewrite credential; it never returns the
 * session cookie or a refresh token. The IME receives it through the local
 * bridge from the page and stores it in Keystore-backed app-private storage.
 */
export const POST = defineRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, body, request }) =>
      grantKeyboardRewrite(identity, (body ?? {}) as Record<string, unknown>, request.headers),
  }
);
