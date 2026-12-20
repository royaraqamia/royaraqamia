import { NextRequest } from 'next/server';
import { shortenUrl } from '@/backend/controllers/linksnap';
import { shortenRateLimitPolicy } from '@/backend/config/rate-limiter';
import { checkRateLimitApi } from '@/backend/middleware/http';
import { stampVisitorCookie, visitorKeyFor } from '@/backend/middleware/visitor-cookie';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { getClientIp } from '@/backend/transport/http';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { JsonBodyTooLargeError, readJsonWithin } from '@/backend/transport/json-body';
import { resolveOptionalMember } from '@/backend/transport/session-or-bearer-handler';

export async function POST(req: NextRequest) {
  const authorization = req.headers.get('Authorization');
  const user = await resolveOptionalMember(authorization);
  const userId = user?.id ?? null;
  const ip = getClientIp(req);

  // The credential, then the ceiling, then the bounded body: no body byte is
  // parsed before the account's rate limit has answered.
  const rateLimited = await checkRateLimitApi(shortenRateLimitPolicy(userId, ip));
  if (rateLimited) return toNextResponse(rateLimited);

  let body: Record<string, unknown> = {};
  try {
    const parsed = await readJsonWithin(req);
    if (parsed !== null && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch (error) {
    if (error instanceof JsonBodyTooLargeError) {
      return toNextResponse(
        jsonResult(413, { success: false, error: HTTP_FAILURE_COPY.bodyTooLarge })
      );
    }
    // Malformed JSON is treated as an empty body; the controller answers 400.
  }

  // The counted action mints the visitor id it counts against (ADR-0176): the
  // middleware stopped stamping it on documents because a response that sets a
  // cookie is never cached at the edge, and a `POST` is not cached at all.
  const visitor = visitorKeyFor(req);
  const response = toNextResponse(
    await shortenUrl(authorization, ip, body, visitor.key, { skipRateLimit: true, userId })
  );

  return visitor.minted ? stampVisitorCookie(response, visitor.key) : response;
}
