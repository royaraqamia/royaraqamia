import { NextRequest } from 'next/server';

import { syncFlashcards } from '@/backend/controllers/flashcards';
import { toNextResponse } from '@/backend/transport/http-result';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  return toNextResponse(await syncFlashcards(searchParams));
}
