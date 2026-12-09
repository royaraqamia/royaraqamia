import { NextRequest } from 'next/server';

import { deleteCard, updateCard } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import { parseBody } from '@/backend/transport/request-body';
import { FlashcardDeleteSchema, FlashcardUpdateSchema } from '@/shared/contracts/flashcards';

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = parseBody(FlashcardUpdateSchema, await req.json().catch(() => null));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await updateCard(id, parsed.data));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = parseBody(FlashcardDeleteSchema, await req.json().catch(() => ({})));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await deleteCard(id, parsed.data));
}
