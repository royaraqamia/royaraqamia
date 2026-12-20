import type { NextRequest } from 'next/server';

import { withAppUpdateGate } from '@/backend/middleware/app-update';
import { withLegacyNotificationsRedirect } from '@/backend/middleware/legacy-notifications';
import { updateSession } from '@/backend/middleware/session';
import { bundledPreflight, withBundledCors } from '@/backend/transport/cors';

/**
 * Edge middleware: the app-update gate, then the session.
 *
 * It writes no cookies of its own. Everything a visitor needs per-request is
 * either the session (`updateSession` rotates that, and a signed-in request
 * bypasses the cache anyway) or a value the page passes down — the country is a
 * server prop now (`backend/transport/geo.ts`). A response that carries
 * `Set-Cookie` is never stored by a shared cache, so a cookie written here would
 * cost the document its cacheability (ADR-0176).
 *
 * The bundled origin's crossing is derived here (#2506): the app target's
 * documents answer `https://localhost`, so their reads and writes address the
 * site cross-origin. One check on the request's `Origin` makes every API answer
 * readable by that one caller, and answers the preflight a JSON write sends —
 * the plan's "derived per origin, not copied" (ADR-0281), instead of a wrapper
 * per handler that each new screen has to remember.
 */
export async function proxy(request: NextRequest) {
  // The retired `/notifications?tab=` addresses (ADR-0244) redirect here, where
  // the destination URL is built without the query Next would otherwise copy.
  const legacyRedirect = withLegacyNotificationsRedirect(request);
  if (legacyRedirect) return legacyRedirect;

  // A preflight carries no credentials and asks nothing the gate or the session
  // decides: answer it before either, or a below-floor shell's write would be
  // refused as `426` before the browser ever sent it.
  const preflight = bundledPreflight(request);
  if (preflight) return preflight;

  // Before the session: an app below the supported floor must not spend a
  // Supabase call on an answer the server will refuse anyway (#503).
  const updateRequired = withAppUpdateGate(request);
  if (updateRequired) return withBundledCors(request, updateRequired);

  return withBundledCors(request, await updateSession(request));
}

export const config = {
  // Middleware runs before the cache lookup, so every path matched here costs
  // one invocation. On Hobby the binding budgets are Function Invocations and
  // Fluid Active CPU, and most requests to this site are assets that need
  // neither an auth decision nor a document render. Excluding them is safe:
  // the middleware only ever acts on navigations and API calls (`/admin`,
  // `/account`, `/auth/*` carry no extension; the API layer authenticates
  // itself with `withAuthenticatedUser`).
  matcher: [
    // The bundle reads this manifest cross-origin for the account update row;
    // the generic JSON exclusion below would otherwise leave it without CORS.
    '/android/latest.json',
    '/((?!_next/static|_next/image|monitoring|favicon\\.ico|manifest\\.json|sw\\.js|sw-version\\.js|sw-push-config\\.js|sw-routing\\.js|design-system/|\\.well-known/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|css|js|mjs|map|json|txt|xml|woff|woff2|ttf|otf|mp4|webmanifest)$).*)',
  ],
};
