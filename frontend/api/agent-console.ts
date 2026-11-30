import { request } from '@/frontend/transport/http';
import type {
  AgentConsoleSnapshot,
  AgentConsoleWriteResult,
} from '@/shared/contracts/agent-console';

const PATH = '/api/admin/agent/console';

/** The operator's proof read, never cached (another account's activity). */
export async function getAgentConsole(): Promise<AgentConsoleSnapshot> {
  const result = await request<{ success: boolean; snapshot: AgentConsoleSnapshot }>(PATH, {
    cache: 'no-store',
  });
  return result.snapshot;
}

/** The deployment-wide run switch. The member's own pause is untouched. */
export async function setAgentConsolePaused(paused: boolean): Promise<void> {
  await request<AgentConsoleWriteResult>(PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paused }),
  });
}

/** The console's one write into a member-owned row: revoke a live grant. */
export async function revokeAgentConsoleGrant(id: string): Promise<void> {
  await request<AgentConsoleWriteResult>(`${PATH}/grants/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
