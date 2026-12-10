import { NextRequest } from 'next/server';

import { createDeckShare, getDeckShare } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import { parseBody } from '@/backend/transport/request-body';
import { DeckShareCreateSchema } from '@/shared/contracts/flashcards';

/** The owner's link for one deck: read it, or create/rotate it. */
export async function GET(req: NextRequest) {
  const deckId = req.nextUrl.searchParams.get('deckId') ?? '';
  return toNextResponse(await getDeckShare(deckId));
}

export async function POST(req: NextRequest) {
  const parsed = parseBody(DeckShareCreateSchema, await req.json().catch(() => null));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await createDeckShare(parsed.data));
}
