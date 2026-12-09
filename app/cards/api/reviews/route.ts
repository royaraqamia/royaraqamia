import { NextRequest } from 'next/server';

import { recordFlashcardReview } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';
import { parseBody } from '@/backend/transport/request-body';
import { FlashcardReviewInputSchema } from '@/shared/contracts/flashcards';

export async function POST(req: NextRequest) {
  const parsed = parseBody(FlashcardReviewInputSchema, await req.json().catch(() => null));
  if (!parsed.ok) return toNextResponse(parsed.result);
  return toNextResponse(await recordFlashcardReview(parsed.data));
}
