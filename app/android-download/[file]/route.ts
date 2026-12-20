import { apkDownload } from '@/backend/services/android/apk-download';
import {
  defineStreamRoute,
  type RouteFacts,
  type RouteOutcome,
  type StreamRouteOptions,
} from '@/backend/transport/route';

/**
 * `/android-download/<file>`: the origin's half of the APK download.
 *
 * A device never sees this path — `next.config.js` rewrites
 * `/android/<file>.apk` and `/android/app-bundle-<version>.zip` to it, which
 * keeps the URLs the manifest names (ADR-0047, ADR-0282) while letting the
 * answer carry this app's headers instead of the storage bucket's
 * `Set-Cookie`. The route is reachable directly; it serves the same public
 * bytes either way.
 *
 * The work is in the service: this is a thin controller, and the cache policy
 * lives beside the whitelist of headers the bucket is allowed to contribute.
 */
export const runtime = 'nodejs';

type FileParams = { file: string };

function defineFileRoute<const F extends RouteFacts>(
  facts: F,
  options: StreamRouteOptions<F, FileParams, RouteOutcome>
) {
  return defineStreamRoute<F, FileParams, RouteOutcome>(facts, options);
}

export const GET = defineFileRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request, params }) =>
      apkDownload({
        file: params.file,
        range: request.headers.get('range'),
        base: process.env.NEXT_PUBLIC_SUPABASE_URL,
      }),
  }
);

export const HEAD = defineFileRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request, params }) =>
      apkDownload({
        file: params.file,
        range: request.headers.get('range'),
        base: process.env.NEXT_PUBLIC_SUPABASE_URL,
        head: true,
      }),
  }
);
