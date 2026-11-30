import type {
  AgentActionAuditRepository,
  AgentActionAuditPageRequest,
} from '@/backend/repositories/agent/agent-action-audit-repository';
import type { McpAppToolsService } from '@/backend/services/mcp/marketplace/app-tools-service';
import { agentCapabilities } from '@/backend/services/tools/registry';
import { appToolParts } from '@/shared/contracts/chat-agent-actions';
import {
  agentAuditAnswer,
  agentAuditAppGone,
  agentAuditCause,
  agentAuditSentence,
  type AgentActionAuditRow,
} from '@/shared/contracts/agent-action-audit';

/**
 * The member's audit trail (ADR-0180 consequences, #1439).
 *
 * The repository bounds and scopes the rows; nothing here widens the read.
 * This service adds the two things the raw row does not carry: the owner of the
 * tool from the one registry, and the remote app's name from the member's own
 * connections. Both are read now, not stored, so a rename updates the history
 * and a disconnected app is reported as gone instead of losing its sentence.
 *
 * The answer is projected onto safe fields only. The arguments stay in the one
 * audit row — they are never copied into this response, which is what keeps a
 * credential out of a second store.
 */
export interface AgentActionAuditServiceDeps {
  actions: AgentActionAuditRepository;
  appNames: Pick<McpAppToolsService, 'names'>;
  /** Overridable so a test can pin a small registry. */
  productTools?: () => Record<string, string>;
}

function registryProducts(): Record<string, string> {
  const products: Record<string, string> = {};
  for (const capability of agentCapabilities()) {
    if (capability.agentName) products[capability.agentName] = capability.owner;
  }
  return products;
}

export class AgentActionAuditService {
  constructor(private readonly deps: AgentActionAuditServiceDeps) {}

  async list(
    userId: string,
    page: AgentActionAuditPageRequest = {}
  ): Promise<{ rows: AgentActionAuditRow[]; nextCursor: string | null }> {
    const products = (this.deps.productTools ?? registryProducts)();
    const answer = await this.deps.actions.list(userId, { ...page, productTools: products });

    const connectionIds = [
      ...new Set(
        answer.rows.flatMap((row) => {
          const parts = appToolParts(row.tool);
          return parts ? [parts.connectionId] : [];
        })
      ),
    ];
    // A name we cannot resolve is a connection that is gone. The card still
    // reads, exactly as it does in the thread (#1225).
    const names = await this.deps.appNames
      .names(userId, connectionIds)
      .catch(() => new Map<string, string>());

    const rows = answer.rows.map((row): AgentActionAuditRow => {
      const parts = appToolParts(row.tool);
      const appName = parts ? (names.get(parts.connectionId) ?? null) : null;
      return {
        id: row.id,
        createdAt: row.createdAt,
        product: products[row.tool] ?? (parts ? 'mcp-store' : 'assistant'),
        outcome: row.status,
        cause: agentAuditCause(row.status, row.grantId),
        sentence: agentAuditSentence(row.tool, row.args, appName),
        answer: agentAuditAnswer(row.status, row.result),
        appName,
        appGone: agentAuditAppGone(row.tool, appName),
      };
    });

    return { rows, nextCursor: answer.nextCursor };
  }
}
