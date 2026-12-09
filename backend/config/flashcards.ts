import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createFlashcardsRepository } from '@/backend/repositories/flashcards';
import { FlashcardsService } from '@/backend/services/flashcards/flashcards-service';

/** Flashcards' sync service, scoped to the caller's session client (RLS applies). */
export function createFlashcardsService(supabase: SupabaseClient<Database>): FlashcardsService {
  return new FlashcardsService(createFlashcardsRepository(supabase));
}
