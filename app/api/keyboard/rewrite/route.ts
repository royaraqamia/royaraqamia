import {
  authenticateKeyboardRewrite,
  rewriteKeyboardText,
} from '@/backend/controllers/keyboard-rewrite';
import { defineRoute } from '@/backend/transport/route';

/**
 * The keyboard's only network action (ADR-0220 decision 2).
 *
 * No session cookie is read here. The request must carry the scoped IME
 * credential in `Authorization: Bearer` and the current composing text as its
 * whole body; the controller caps both sides, spends the member's allowance and
 * releases it if the one provider call fails.
 */
export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    authenticate: async (request) =>
      authenticateKeyboardRewrite(request.headers.get('authorization')),
    handler: async ({ identity, body }) =>
      rewriteKeyboardText(identity, (body ?? {}) as Record<string, unknown>),
  }
);
