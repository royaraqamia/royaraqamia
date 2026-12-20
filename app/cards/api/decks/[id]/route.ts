import { deleteDeck, updateDeck } from '@/backend/controllers/flashcards';
import { parseBody } from '@/backend/transport/request-body';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';
import { DeckDeleteSchema, DeckUpdateSchema } from '@/shared/contracts/flashcards';

type IdParams = { id: string };

function defineIdRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, IdParams, RouteOutcome>
) {
  return defineRoute<F, IdParams>(facts, options);
}

export const PATCH = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) => {
      const parsed = parseBody(DeckUpdateSchema, body);
      if (!parsed.ok) return parsed.result;
      return updateDeck(params.id, parsed.data);
    },
  }
);

export const DELETE = defineIdRoute(
  { who: 'member', limiter: 'none', body: 'json', telemetry: 'none' },
  {
    handler: async ({ params, body }) => {
      const parsed = parseBody(DeckDeleteSchema, body === undefined ? {} : body);
      if (!parsed.ok) return parsed.result;
      return deleteDeck(params.id, parsed.data);
    },
  }
);
