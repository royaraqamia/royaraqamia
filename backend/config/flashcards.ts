import type { SupabaseClient } from '@supabase/supabase-js';

import { getPublicSupabase } from '@/backend/config/supabase';
import type { Database } from '@/backend/models/database.types';
import { createFlashcardsRepository } from '@/backend/repositories/flashcards';
import { FlashcardsService } from '@/backend/services/flashcards/flashcards-service';

/** Flashcards' sync service, scoped to the caller's session client (RLS applies). */
export function createFlashcardsService(supabase: SupabaseClient<Database>): FlashcardsService {
  return new FlashcardsService(createFlashcardsRepository(supabase));
}

/**
 * The read-only half a public page gets: the publishable key, no session.
 *
 * The only thing it may call is the share preview, which is a security-definer
 * function that takes a token and answers a fixed projection; the table itself
 * has no grant to `anon`, so nothing else in the product is reachable this way.
 */
export function createPublicFlashcardsService(): FlashcardsService {
  return new FlashcardsService(createFlashcardsRepository(getPublicSupabase()));
}
