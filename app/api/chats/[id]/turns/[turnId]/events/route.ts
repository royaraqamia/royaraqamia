import { NextRequest } from 'next/server';

import { streamChatTurnEvents } from '@/backend/controllers/chat';

/**
 * The durable event stream (ADR-0233 decision 3).
 *
 * `Last-Event-ID` or `?after=` is the replay cursor. The route sends what the
 * reader missed and then tails until the turn settles, so a reopened thread
 * never sits on an empty stream and a reconnect never starts a second turn.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; turnId: string }> }
) {
  const { id, turnId } = await params;
  const after = req.nextUrl.searchParams.get('after') ?? undefined;
  return streamChatTurnEvents(id, turnId, req.headers, after);
}

/**
 * The app's stream transport issues a POST with an empty body. The cursor still
 * travels in `?after=`, so a reconnected app replays from where it stopped.
 */
export const POST = GET;
