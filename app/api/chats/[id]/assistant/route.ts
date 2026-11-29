import { NextRequest } from 'next/server';

import { startChatAgentTurn } from '@/backend/controllers/chat';
import { toNextResponse } from '@/backend/transport/http-result';

/**
 * Start an assistant turn (ADR-0233).
 *
 * The POST reserves the allowance, writes the question and opens a queued row.
 * It answers JSON with the turn id, never an event stream: the runner owns the
 * answer, and the reader subscribes separately so a closed tab cannot cancel it.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = req.nextUrl.searchParams.get('action');
  const event = req.nextUrl.searchParams.get('event');
  const origin = action && event ? { toolId: action, eventId: event } : undefined;
  return toNextResponse(await startChatAgentTurn(id, body, req.headers, origin));
}
