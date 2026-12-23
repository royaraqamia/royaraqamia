import { env } from '@/backend/config/env';
import { getAdminSupabase } from '@/backend/config/supabase';
import { createSupabaseTelegramRepository } from '@/backend/repositories/telegram/telegram-repository';
import { TelegramLinkService } from '@/backend/services/telegram/telegram-link-service';

/** The account page's link service wiring (ADR 0301). */
export function createTelegramLinkService(): TelegramLinkService {
  return new TelegramLinkService({
    repo: createSupabaseTelegramRepository(getAdminSupabase()),
    botUsername: env.telegramMemberBotUsername,
  });
}
