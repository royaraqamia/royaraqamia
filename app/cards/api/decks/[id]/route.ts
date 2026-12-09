import { NextRequest } from 'next/server';

import { deleteDeck, updateDeck } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import { parseBody } from '@/backend/transport/request-body';
import { DeckDeleteSchema, DeckUpdateSchema } from '@/shared/contracts/flashcards';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = parseBody(DeckUpdateSchema, await req.json().catch(() => null));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await updateDeck(id, parsed.data));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = parseBody(DeckDeleteSchema, await req.json().catch(() => ({})));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await deleteDeck(id, parsed.data));
}
