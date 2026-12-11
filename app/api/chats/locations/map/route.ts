import { NextRequest } from 'next/server';

import { getChatLocationMap } from '@/backend/controllers/chat';

/**
 * One location card's map (ADR-0267). `messageId` draws a stored point;
 * `latitude`/`longitude` draw the point a member is about to send. Both answer
 * only to an active member of the conversation the query names.
 */
export async function GET(req: NextRequest) {
  return getChatLocationMap(req);
}
