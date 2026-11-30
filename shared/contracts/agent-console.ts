import { z } from 'zod';

import {
  AgentAuditCauseSchema,
  AGENT_AUDIT_CAUSE_COPY,
  AGENT_AUDIT_OUTCOME_COPY,
} from '@/shared/contracts/agent-action-audit';
import { ChatAgentActionStatusSchema } from '@/shared/contracts/chat-agent-actions';

/**
 * What the operator may see of the agent (#1450, ADR-0180 consequences).
 *
 * The boundary is a shape, not a promise. Every field here is a count, an id, a
 * fixed state or a sentence the server already stored for the member. There is
 * no question, no partial answer, no task prompt, no memory text and no tool
 * argument or result: a member's words never reach this contract. The repository
 * selects those columns explicitly and the service maps them one by one.
 */

/** A turn and a run are different things; the operator sees both. */
export const AGENT_CONSOLE_ORIGINS = ['member', 'run'] as const;
export type AgentConsoleOrigin = (typeof AGENT_CONSOLE_ORIGINS)[number];

export const AGENT_CONSOLE_TURN_STATES = [
  'queued',
  'running',
  'settled',
  'failed',
  'cancelled',
] as const;
export type AgentConsoleTurnState = (typeof AGENT_CONSOLE_TURN_STATES)[number];

export const AGENT_CONSOLE_TASK_STATUSES = [
  'active',
  'paused',
  'running',
  'failed',
  'done',
] as const;
export type AgentConsoleTaskStatus = (typeof AGENT_CONSOLE_TASK_STATUSES)[number];

export const AGENT_CONSOLE_PAGE_SIZE = 25;
export const AGENT_CONSOLE_MAX_PAGE_SIZE = 50;

/** A failure the service cannot name is still one sentence, never raw error text. */
export const AGENT_CONSOLE_UNKNOWN_FAILURE = 'تعذّر تحديد سبب الفشل.';

export const AgentConsoleTurnSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  memberId: z.string(),
  origin: z.enum(AGENT_CONSOLE_ORIGINS),
  state: z.enum(AGENT_CONSOLE_TURN_STATES),
  /** Retries already taken, not the number allowed. */
  attempts: z.number().int().nonnegative(),
  /** A fixed failure sentence known to the member's own turn screen. */
  failure: z.string(),
});
export type AgentConsoleTurn = z.infer<typeof AgentConsoleTurnSchema>;

/** A member turn or a scheduled run's turn still in the queue. */
export const AgentConsoleInFlightTurnSchema = AgentConsoleTurnSchema.omit({ failure: true });
export type AgentConsoleInFlightTurn = z.infer<typeof AgentConsoleInFlightTurnSchema>;

/** A claimed scheduled task under a live lease - a run, not a member's turn. */
export const AgentConsoleRunSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  userId: z.string(),
  kind: z.string(),
  status: z.string(),
  leaseExpiresAt: z.string().nullable(),
  attempts: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  tokens: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  remoteCalls: z.number().int().nonnegative(),
});
export type AgentConsoleRun = z.infer<typeof AgentConsoleRunSchema>;

/** The audit row's own words; no argument and no result is carried here. */
export const AgentConsoleActionSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  tool: z.string(),
  outcome: ChatAgentActionStatusSchema,
  cause: AgentAuditCauseSchema,
  product: z.string(),
  tier: z.number().int().nullable(),
});
export type AgentConsoleAction = z.infer<typeof AgentConsoleActionSchema>;

export const AgentConsoleGrantSchema = z.object({
  id: z.string(),
  userId: z.string(),
  toolId: z.string(),
  grantedAt: z.string(),
  grantedFrom: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type AgentConsoleGrant = z.infer<typeof AgentConsoleGrantSchema>;

export const AgentConsoleTaskSchema = z.object({
  id: z.string(),
  userId: z.string(),
  kind: z.string(),
  status: z.string(),
  /** A cron expression or a single instant; never the task's prompt. */
  schedule: z.string(),
  timezone: z.string(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  attempts: z.number().int().nonnegative(),
  tierCeiling: z.number().int().nonnegative(),
});
export type AgentConsoleTask = z.infer<typeof AgentConsoleTaskSchema>;

/** What one member's runs cost today. No name, no email, no prompt. */
export const AgentConsoleMemberCostSchema = z.object({
  userId: z.string(),
  turnsToday: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  remoteCalls: z.number().int().nonnegative(),
});
export type AgentConsoleMemberCost = z.infer<typeof AgentConsoleMemberCostSchema>;

export const AgentConsoleCountsSchema = z.object({
  turns: z.number().int().nonnegative(),
  failedTurns: z.number().int().nonnegative(),
  turnsInFlight: z.number().int().nonnegative(),
  actions: z.number().int().nonnegative(),
  liveGrants: z.number().int().nonnegative(),
  revokedGrants: z.number().int().nonnegative(),
  tasks: z.number().int().nonnegative(),
  runningTasks: z.number().int().nonnegative(),
  memories: z.number().int().nonnegative(),
  tokensToday: z.number().int().nonnegative(),
  toolCallsToday: z.number().int().nonnegative(),
  remoteCallsToday: z.number().int().nonnegative(),
});
export type AgentConsoleCounts = z.infer<typeof AgentConsoleCountsSchema>;

export const AgentConsoleSnapshotSchema = z.object({
  generatedAt: z.string(),
  paused: z.boolean(),
  counts: AgentConsoleCountsSchema,
  failedTurns: z.array(AgentConsoleTurnSchema),
  inFlightTurns: z.array(AgentConsoleInFlightTurnSchema),
  runs: z.array(AgentConsoleRunSchema),
  actions: z.array(AgentConsoleActionSchema),
  grants: z.array(AgentConsoleGrantSchema),
  tasks: z.array(AgentConsoleTaskSchema),
  members: z.array(AgentConsoleMemberCostSchema),
});
export type AgentConsoleSnapshot = z.infer<typeof AgentConsoleSnapshotSchema>;

export const AgentConsoleResultSchema = z.object({
  success: z.boolean(),
  snapshot: AgentConsoleSnapshotSchema.optional(),
  error: z.string().optional(),
});
export type AgentConsoleResult = z.infer<typeof AgentConsoleResultSchema>;

export const AgentConsolePauseSchema = z.object({ paused: z.boolean() });
export type AgentConsolePause = z.infer<typeof AgentConsolePauseSchema>;

export const AgentConsoleRevokeSchema = z.object({ id: z.string().uuid() });

export const AgentConsoleWriteResultSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
});
export type AgentConsoleWriteResult = z.infer<typeof AgentConsoleWriteResultSchema>;

/** The words are the ones the member's own audit and turn screens already read. */
export const AGENT_CONSOLE_STATE_COPY: Record<AgentConsoleTurnState, string> = {
  queued: 'بانتظار التنفيذ',
  running: 'قيد التنفيذ',
  settled: 'انتهى',
  failed: 'فشل',
  cancelled: 'أُلغي',
};

export const AGENT_CONSOLE_ORIGIN_COPY: Record<AgentConsoleOrigin, string> = {
  member: 'محادثة عضو',
  run: 'تشغيل مجدول',
};

export const AGENT_CONSOLE_CAUSE_COPY = AGENT_AUDIT_CAUSE_COPY;
export const AGENT_CONSOLE_OUTCOME_COPY = AGENT_AUDIT_OUTCOME_COPY;
