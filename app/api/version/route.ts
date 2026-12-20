import { getAppVersion } from '@/backend/controllers/version';
import { defineRoute } from '@/backend/transport/route';

// The payload is frozen at build time (version, release, commit), so this is a
// static route: Next serves it from the build output and the CDN instead of
// invoking a function per request. It backs the post-deploy probe in README.md —
// nothing in the client polls it (ADR-0039).
export const dynamic = 'force-static';

export const GET = defineRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  { handler: async () => getAppVersion() }
);
