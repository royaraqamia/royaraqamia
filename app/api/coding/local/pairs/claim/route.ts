import { claimCodingLocalPair } from '@/backend/controllers/coding';
import { codingPairClaimRateLimitPolicy } from '@/backend/config/rate-limiter';
import { jsonResult } from '@/backend/transport/http-result';
import { defineRoute } from '@/backend/transport/route';
import { ClaimCodingLocalPairSchema } from '@/shared/contracts/coding-agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * No session and no same-origin check: the caller is the companion on the
 * member's device, and the one-time code in the body is the credential. Only
 * its digest is stored, and it is cleared the moment it is spent.
 */
export const POST = defineRoute(
  { who: 'public', limiter: 'ip', body: 'json', telemetry: 'none' },
  {
    limiters: { ip: (ip) => codingPairClaimRateLimitPolicy(ip) },
    handler: async ({ body }) => {
      const parsed = ClaimCodingLocalPairSchema.safeParse(body ?? null);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' });
      }
      return claimCodingLocalPair(parsed.data);
    },
  }
);
