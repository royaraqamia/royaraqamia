import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createSupabaseAgentTaskRepository } from '@/backend/repositories/agent/agent-task-repository';
import {
  AgentTaskRunnerService,
  type AgentTaskRunnerDeps,
} from '@/backend/services/agent/agent-task-runner-service';
import { createFcmPushService } from '@/backend/config/push';
import { openAgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import {
  createSupabaseChatAgentService,
  createSupabaseChatService,
  createTelegramDoorService,
} from '@/backend/config/chat';
import { getAdminSupabase } from '@/backend/config/supabase';
import { agentRunsPaused } from '@/backend/config/agent-console';
import { env } from '@/backend/config/env';

/**
 * The phone, built once per process: its adapter caches the OAuth token, so a
 * new service per reminder would buy a fresh Google token for every sentence.
 */
let phone: ReturnType<typeof createFcmPushService> | null = null;

function fcm(): ReturnType<typeof createFcmPushService> {
  phone ??= createFcmPushService();
  return phone;
}

/**
 * The scheduled runner's wiring (ADR-0184, #1444).
 *
 * The task table is read and written on the service role because one sweep spans
 * members; the run itself acts as the member through a session minted for it, so
 * every tool still runs under the member's own RLS. Both operator stops are read
 * here, once per sweep: `AGENT_TASKS_DISABLED` and the console's config row.
 *
 * The phone is the native shell's transport and no-ops until Firebase is
 * configured, exactly like every other FCM producer (#1445).
 */
export function createAgentTaskRunnerService(
  deps: Partial<AgentTaskRunnerDeps> = {}
): AgentTaskRunnerService {
  return new AgentTaskRunnerService({
    tasks: createSupabaseAgentTaskRepository(getAdminSupabase()),
    paused: env.agentTasksDisabled,
    operatorPaused: agentRunsPaused,
    openSession: (userId) => openAgentTurnSession(userId),
    chats: (supabase: SupabaseClient<Database>) => createSupabaseChatService(supabase),
    agent: (supabase: SupabaseClient<Database>) => createSupabaseChatAgentService(supabase),
    notify: (userId, payload) => fcm().sendToUser(userId, payload),
    ...(env.telegramMemberBotToken
      ? {
          notifyTelegram: (userId: string, body: string) =>
            createTelegramDoorService().notifyUser(userId, body),
        }
      : {}),
    ...deps,
  });
}
