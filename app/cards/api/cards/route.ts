import { NextRequest } from 'next/server';

import { createCard } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import { parseBody } from '@/backend/transport/request-body';
import { FlashcardWriteSchema } from '@/shared/contracts/flashcards';

export async function POST(req: NextRequest) {
  const parsed = parseBody(FlashcardWriteSchema, await req.json().catch(() => null));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await createCard(parsed.data));
}
