import { deckSharePreviewRateLimitPolicy } from '@/backend/config/rate-limiter';
import { getSharedDeckPreview, revokeDeckShare } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import {
  defineRoute,
  type RouteFacts,
  type RouteOptions,
  type RouteOutcome,
} from '@/backend/transport/route';

type TokenParams = { token: string };

function defineTokenRoute<const F extends RouteFacts, O extends RouteOutcome = RouteOutcome>(
  facts: F,
  options: RouteOptions<F, TokenParams, O>
) {
  return defineRoute<F, TokenParams, O>(facts, options);
}

/**
 * The public preview behind a share token (#2510).
 *
 * The bundled `/cards/shared/[token]` document reads the same snapshot the
 * public page draws; the IP ceiling is the descriptor's and matches the page's,
 * so a token crawl cannot spend the database through the app route either.
 */
export const GET = defineTokenRoute(
  { who: 'public', limiter: 'ip', body: 'none', telemetry: 'none' },
  {
    limiters: { ip: (ip) => deckSharePreviewRateLimitPolicy(ip) },
    handler: async ({ params }) => getSharedDeckPreview(params.token),
  }
);

/** Revoking a link: the token stops answering, and its snapshot is wiped. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return toNextResponse(await revokeDeckShare(token));
}
