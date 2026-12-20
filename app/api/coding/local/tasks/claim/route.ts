import {
  authenticateCodingDeviceGrant,
  claimCodingLocalTask,
  codingBearerToken,
} from '@/backend/controllers/coding';
import { defineRoute } from '@/backend/transport/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * The companion's poll for work. The grant bearer is the only credential, and
 * the answer is one task spec whose callback token is minted here, not stored
 * in plaintext anywhere.
 */
export const POST = defineRoute(
  { who: 'token', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    authenticate: async (request) => authenticateCodingDeviceGrant(request.headers),
    handler: async ({ request }) => claimCodingLocalTask(codingBearerToken(request.headers) ?? ''),
  }
);
