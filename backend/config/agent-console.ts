import { createSupabaseAgentConsoleRepository } from '@/backend/repositories/admin/agent-console-repository';
import {
  AgentConsoleService,
  type AgentConsoleServiceDeps,
} from '@/backend/services/agent/agent-console-service';
import { getAdminSupabase } from '@/backend/config/supabase';

/**
 * The console's one wiring point (#1450).
 *
 * A single service-role client reads across members; the Admin adapter is the
 * only door to it, and the runner reads the same repository's `paused` flag so
 * the console's kill switch and the sweep agree on one row.
 */
export function createAgentConsoleService(
  deps: Partial<AgentConsoleServiceDeps> = {}
): AgentConsoleService {
  return new AgentConsoleService({
    console: createSupabaseAgentConsoleRepository(getAdminSupabase()),
    ...deps,
  });
}

/** The operator's runtime stop (ADR-0184 decision 7), read once per sweep. */
export function agentRunsPaused(): Promise<boolean> {
  return createSupabaseAgentConsoleRepository(getAdminSupabase()).paused();
}
