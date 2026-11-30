import type { SupabaseClient } from '@supabase/supabase-js';

import { createDefaultMcpAppToolsService } from '@/backend/config/mcp';
import type { Database } from '@/backend/models/database.types';
import { createSupabaseAgentActionAuditRepository } from '@/backend/repositories/agent/agent-action-audit-repository';
import { AgentActionAuditService } from '@/backend/services/agent/agent-action-audit-service';

/**
 * The audit page is wired on the caller's own session (ADR-0180, #1439). The
 * RPC refuses a user id that is not `auth.uid()`, so handing it the member's
 * client is what makes another member's row unreachable — no service role here.
 * App names come from the same service the thread's cards use, so a rename
 * reaches both surfaces at once.
 */
export function createAgentActionAuditFor(
  supabase: SupabaseClient<Database>
): AgentActionAuditService {
  return new AgentActionAuditService({
    actions: createSupabaseAgentActionAuditRepository(supabase),
    appNames: createDefaultMcpAppToolsService(),
  });
}
