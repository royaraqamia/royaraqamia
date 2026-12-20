import { NextRequest } from 'next/server';
import { jsonResult, toNextResponse } from '@/backend/transport/http-result';
import { getClientIp } from '@/backend/transport/http';
import { updatePassword } from '@/backend/controllers/auth';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { JsonBodyTooLargeError, readJsonWithin } from '@/backend/transport/json-body';

async function readBody(req: NextRequest): Promise<Record<string, unknown> | Response> {
  try {
    const body = await readJsonWithin(req);
    return body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch (error) {
    if (error instanceof JsonBodyTooLargeError) {
      return toNextResponse(
        jsonResult(413, { success: false, error: HTTP_FAILURE_COPY.bodyTooLarge })
      );
    }
    return {};
  }
}

export async function POST(req: NextRequest) {
  const body = await readBody(req);
  if (body instanceof Response) return body;
  return toNextResponse(await updatePassword(body, getClientIp(req)));
}
