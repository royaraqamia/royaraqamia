import {
  readAssistantIdentity,
  resetAssistantIdentity,
  saveAssistantIdentity,
} from '@/backend/controllers/assistant-identity';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

/**
 * `/api/account/assistant/identities/[key]` (ADR-0234 decision 2).
 *
 * `default` is the general assistant's one row; any other key is a catalogue
 * specialist. The controller refuses a key that is neither. All three answers
 * are `no-store`: a name belongs to one member.
 */
type KeyParams = { key: string };

function defineKeyRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, KeyParams, RouteOutcome>
) {
  return defineRoute<F, KeyParams>(facts, options);
}

export const GET = defineKeyRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params }) => readAssistantIdentity(identity, params.key),
  }
);

export const PUT = defineKeyRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ identity, params, body, request }) =>
      saveAssistantIdentity(
        identity,
        (body ?? {}) as Record<string, unknown>,
        request.headers,
        params.key
      ),
  }
);

export const DELETE = defineKeyRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ identity, params, request }) =>
      resetAssistantIdentity(identity, request.headers, params.key),
  }
);
