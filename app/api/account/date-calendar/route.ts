import { NextRequest } from 'next/server';

import { saveDateCalendar } from '@/backend/controllers/account-date-calendar';
import { toNextResponse } from '@/backend/transport/http-result';

/** `PATCH /api/account/date-calendar`: the account's one calendar choice. */
export async function PATCH(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  return toNextResponse(await saveDateCalendar(body, req.headers));
}
