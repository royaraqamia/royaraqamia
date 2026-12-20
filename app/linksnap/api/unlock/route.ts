import { NextRequest, after } from 'next/server';
import { unlockLinkPassword } from '@/backend/controllers/linksnap';
import { unlockRateLimitPolicy } from '@/backend/config/rate-limiter';
import { checkRateLimitApi } from '@/backend/middleware/http';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { getClientIp } from '@/backend/transport/http';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { JsonBodyTooLargeError, readJsonWithin } from '@/backend/transport/json-body';

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  // The ceiling runs before the body is read or parsed.
  const rateLimited = await checkRateLimitApi(unlockRateLimitPolicy(ip));
  if (rateLimited) return toNextResponse(rateLimited);

  let body: { code?: unknown; password?: unknown } = {};
  try {
    const parsed = await readJsonWithin(req);
    if (parsed !== null && typeof parsed === 'object') {
      body = parsed as { code?: unknown; password?: unknown };
    }
  } catch (error) {
    if (error instanceof JsonBodyTooLargeError) {
      return toNextResponse(
        jsonResult(413, { success: false, error: HTTP_FAILURE_COPY.bodyTooLarge })
      );
    }
  }

  return toNextResponse(
    await unlockLinkPassword(
      ip,
      body,
      // The unlock is where a protected link's click actually lands, so its
      // click write and owner notification get the same `after()` treatment as
      // the redirect route; a bare promise can be cut when the response is sent.
      (promise) => after(() => promise),
      { skipRateLimit: true }
    )
  );
}
