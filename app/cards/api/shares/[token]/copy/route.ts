import { copySharedDeck } from '@/backend/controllers/flashcards';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type TokenParams = { token: string };

function defineTokenRoute<const F extends RouteFacts>(
  facts: F,
  options: RouteOptions<F, TokenParams, RouteOutcome>
) {
  return defineRoute<F, TokenParams>(facts, options);
}

/**
 * Adding a shared deck to the signed-in caller's account: one transaction on
 * the server, priced against the receiver's ceilings.
 */
export const POST = defineTokenRoute(
  { who: 'member', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ params }) => copySharedDeck(params.token),
  }
);
