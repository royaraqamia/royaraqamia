import type {
  AgentConsoleRepository,
  AgentConsoleSource,
  AgentConsoleSourceTurn,
} from '@/backend/repositories/admin/agent-console-repository';
import { agentCapabilities } from '@/backend/services/tools/registry';
import { AppError } from '@/backend/shared/errors';
import { agentAuditCause } from '@/shared/contracts/agent-action-audit';
import { appToolParts } from '@/shared/contracts/chat-agent-actions';
import {
  AGENT_CONSOLE_MAX_PAGE_SIZE,
  AGENT_CONSOLE_ORIGINS,
  AGENT_CONSOLE_PAGE_SIZE,
  AGENT_CONSOLE_TURN_STATES,
  AGENT_CONSOLE_UNKNOWN_FAILURE,
  type AgentConsoleOrigin,
  type AgentConsoleSnapshot,
  type AgentConsoleTurnState,
} from '@/shared/contracts/agent-console';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';

/**
 * The operator's proof (ADR-0180 consequences, #1450).
 *
 * The repository decides which columns exist; this service decides which words
 * are allowed out. A failed turn keeps the one sentence its own screen stores,
 * only when that sentence is one of the known fixed ones - an unknown error is
 * replaced by a generic line, never shown raw. A turn and a run stay separate
 * rows with separate labels. Nothing here receives a member's question, prompt
 * or memory text, so there is nothing to render by mistake.
 */

const KNOWN_FAILURES = new Set<string>(Object.values(FAILURE_SENTENCES));

export interface AgentConsoleServiceDeps {
  console: AgentConsoleRepository;
  /** Overridable so a test can pin the registry without loading every tool. */
  productTools?: () => Record<string, string>;
}

function registryProducts(): Record<string, string> {
  const products: Record<string, string> = {};
  for (const capability of agentCapabilities()) {
    if (capability.agentName) products[capability.agentName] = capability.owner;
  }
  return products;
}

function bounded(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function turnState(value: string): AgentConsoleTurnState {
  return AGENT_CONSOLE_TURN_STATES.includes(value as AgentConsoleTurnState)
    ? (value as AgentConsoleTurnState)
    : 'failed';
}

function turnOrigin(value: string): AgentConsoleOrigin {
  return AGENT_CONSOLE_ORIGINS.includes(value as AgentConsoleOrigin)
    ? (value as AgentConsoleOrigin)
    : 'member';
}

/** A known failure is the member's own sentence; an unknown one is never copied. */
export function consoleFailureSentence(error: string | null): string {
  return error && KNOWN_FAILURES.has(error) ? error : AGENT_CONSOLE_UNKNOWN_FAILURE;
}

export class AgentConsoleService {
  constructor(private readonly deps: AgentConsoleServiceDeps) {}

  async snapshot(limit = AGENT_CONSOLE_PAGE_SIZE): Promise<AgentConsoleSnapshot> {
    const size = Number.isFinite(limit)
      ? Math.min(AGENT_CONSOLE_MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)))
      : AGENT_CONSOLE_PAGE_SIZE;
    const source: AgentConsoleSource = await this.deps.console.snapshot(size);
    const products = (this.deps.productTools ?? registryProducts)();

    const turn = (row: AgentConsoleSourceTurn) => ({
      id: row.id,
      createdAt: row.createdAt,
      memberId: row.memberId,
      origin: turnOrigin(row.origin),
      state: turnState(row.state),
      attempts: row.attempts,
    });

    return {
      generatedAt: new Date().toISOString(),
      paused: source.paused,
      counts: source.counts,
      failedTurns: source.failedTurns.map((row) => ({
        ...turn(row),
        failure: consoleFailureSentence(row.error),
      })),
      inFlightTurns: source.inFlightTurns.map(turn),
      runs: source.runs.map((row) => ({
        id: row.id,
        taskId: row.taskId,
        userId: row.userId,
        kind: bounded(row.kind, 40),
        status: bounded(row.status, 40),
        leaseExpiresAt: row.leaseExpiresAt,
        attempts: row.attempts,
        startedAt: row.startedAt,
        tokens: row.tokens,
        toolCalls: row.toolCalls,
        remoteCalls: row.remoteCalls,
      })),
      actions: source.actions.map((row) => ({
        id: row.id,
        createdAt: row.createdAt,
        tool: bounded(row.tool, 200),
        outcome: row.outcome,
        cause: agentAuditCause(row.outcome, row.causeGrantId),
        product: products[row.tool] ?? (appToolParts(row.tool) ? 'mcp-store' : 'assistant'),
        tier: row.tier,
      })),
      grants: source.grants.map((row) => ({
        id: row.id,
        userId: row.user_id,
        toolId: bounded(row.tool_id, 120),
        grantedAt: row.granted_at,
        grantedFrom: bounded(row.granted_from, 40),
        lastUsedAt: row.last_used_at,
        revokedAt: row.revoked_at,
      })),
      tasks: source.tasks.map((row) => ({
        id: row.id,
        userId: row.user_id,
        kind: bounded(row.kind, 40),
        status: bounded(row.status, 40),
        schedule: bounded(row.schedule, 120),
        timezone: bounded(row.timezone, 80),
        nextRunAt: row.next_run_at,
        lastRunAt: row.last_run_at,
        attempts: row.attempts,
        tierCeiling: row.tier_ceiling,
      })),
      members: source.members.map((row) => ({
        userId: row.userId,
        turnsToday: row.turnsToday,
        tokens: row.tokens,
        toolCalls: row.toolCalls,
        remoteCalls: row.remoteCalls,
      })),
    };
  }

  async setPaused(paused: boolean): Promise<void> {
    await this.deps.console.setPaused(paused);
  }

  async revokeGrant(id: string): Promise<void> {
    const revoked = await this.deps.console.revokeGrant(id);
    if (!revoked) {
      throw new AppError('الإذن غير موجود أو ملغى بالفعل.', 404);
    }
  }
}
