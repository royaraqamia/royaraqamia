import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createSupabaseAgentTaskRepository } from '@/backend/repositories/agent/agent-task-repository';
import {
  AgentTaskRunnerService,
  type AgentTaskRunnerDeps,
} from '@/backend/services/agent/agent-task-runner-service';
import { openAgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import { createSupabaseChatAgentService, createSupabaseChatService } from '@/backend/config/chat';
import { getAdminSupabase } from '@/backend/config/supabase';
import { env } from '@/backend/config/env';

/**
 * The scheduled runner's wiring (ADR-0184, #1444).
 *
 * The task table is read and written on the service role because one sweep spans
 * members; the run itself acts as the member through a session minted for it, so
 * every tool still runs under the member's own RLS. The operator's stop is read
 * here, once per sweep, from `AGENT_TASKS_DISABLED`.
 */
export function createAgentTaskRunnerService(
  deps: Partial<AgentTaskRunnerDeps> = {}
): AgentTaskRunnerService {
  return new AgentTaskRunnerService({
    tasks: createSupabaseAgentTaskRepository(getAdminSupabase()),
    paused: env.agentTasksDisabled,
    openSession: (userId) => openAgentTurnSession(userId),
    chats: (supabase: SupabaseClient<Database>) => createSupabaseChatService(supabase),
    agent: (supabase: SupabaseClient<Database>) => createSupabaseChatAgentService(supabase),
    ...deps,
  });
}
