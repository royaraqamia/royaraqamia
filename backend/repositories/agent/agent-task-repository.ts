import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';
import { AgentTaskBudgetSchema, type AgentTaskKind } from '@/shared/contracts/agent-tasks';
import type { AgentTaskUsage, ClaimedAgentTask } from '@/backend/shared/domain/agent-task';

type TaskRow = Database['public']['Tables']['agent_tasks']['Row'];
type BudgetRow = { remote_calls: number; tokens: number; tool_calls: number };

/** The due-task backlog one tick reads from the database. */
export interface AgentTaskBacklog {
  dueCount: number;
  oldestDueAt: string | null;
}

/** What a finished attempt writes back onto its run row. */
export interface AgentTaskRunOutcome {
  tokens: number;
  toolCalls: number;
  remoteCalls: number;
  /** The digest message, when the attempt wrote one. */
  messageId: string | null;
  /** One line for the task row and the console. */
  result: string | null;
}

/** What a successful task writes forward. */
export interface AgentTaskCompletion {
  /** The next due instant, or null when a one-shot has no next occurrence. */
  nextRunAt: Date | null;
  /** What the run did, in one line, for the row and the console. */
  lastResult: string;
}

/** What a creation path writes when it schedules a run (ADR-0184, decision 8). */
export interface NewAgentTask {
  userId: string;
  kind: AgentTaskKind;
  /** The member's own sentence, or the agent's own instruction. */
  prompt: string;
  /** An ISO instant or a five-field cron expression. */
  schedule: string;
  /** The member's zone, snapshotted at creation. */
  timezone: string;
  /** When the drain may first claim it. */
  nextRunAt: Date;
}

/**
 * The scheduled task's data access (ADR-0184 decisions 2, 5 and 6, #1444).
 *
 * The claim is one database function rather than a read followed by an update:
 * `for update skip locked` and the conditional update have to be one statement,
 * or two runners can see the same due row. Every write that resolves a claim is
 * conditional on its `lease_token`, so a worker whose lease expired cannot finish
 * the run that replaced it.
 *
 * Reads run on the service role because a sweep spans members; the member's own
 * client reads the same rows through RLS.
 */
export interface AgentTaskRepository {
  /** Schedules one row as the member. The table's RLS is the owner guarantee. */
  create(input: NewAgentTask): Promise<{ id: string }>;
  /** The member's stored zone, before a task snapshots it. */
  timeZone(userId: string): Promise<string | null>;
  /** When the member was last foregrounded, for the away/present choice. */
  lastSeenAt(userId: string): Promise<string | null>;
  /** Fails rows whose last lease lapsed, and closes stale run records. */
  reap(): Promise<number>;
  /** Claims up to `limit` due rows, optionally only the given kinds. */
  claimDue(
    limit: number,
    leaseSeconds: number,
    kinds?: AgentTaskKind[]
  ): Promise<ClaimedAgentTask[]>;
  /** How many rows are due now, and when the oldest was due. */
  backlog(kinds?: AgentTaskKind[]): Promise<AgentTaskBacklog>;
  /** True when the member stopped every task they own. */
  memberPaused(userId: string): Promise<boolean>;
  /** What one member has spent in the Damascus day, or the deployment's day. */
  usageForDay(userId: string | null): Promise<AgentTaskUsage>;
  /** Opens the attempt's row before any work is done. */
  startRun(taskId: string, userId: string): Promise<string>;
  /** Closes the attempt's row with its spend and its digest. */
  finishRun(runId: string, outcome: AgentTaskRunOutcome): Promise<void>;
  /** Closes the attempt's row as failed, keeping anything it did spend. */
  failRun(
    runId: string,
    outcome: Pick<AgentTaskRunOutcome, 'tokens' | 'toolCalls' | 'remoteCalls'> & {
      error: string;
    }
  ): Promise<void>;
  /** Moves the task forward after a successful run. False when the lease was lost. */
  completeTask(
    taskId: string,
    leaseToken: string,
    completion: AgentTaskCompletion
  ): Promise<boolean>;
  /** Releases a claim for a retry. False when the lease was lost. */
  releaseTask(
    taskId: string,
    leaseToken: string,
    reason: string,
    attempts?: number
  ): Promise<boolean>;
  /** Ends a task after its last attempt. False when the lease was lost. */
  failTask(taskId: string, leaseToken: string, reason: string): Promise<boolean>;
}

function toClaimed(row: TaskRow): ClaimedAgentTask {
  const budget = AgentTaskBudgetSchema.safeParse(row.budget);
  if (!budget.success) {
    // The table's own CHECK refuses a budget missing one of the three numbers, so
    // this is a row written before that check existed. Refusing loudly is better
    // than metering it against zero.
    throw repositoryFailure(
      'agent.tasks.claimDue',
      new Error(`task ${row.id} has no readable budget`)
    );
  }

  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind as AgentTaskKind,
    prompt: row.prompt,
    schedule: row.schedule,
    timezone: row.timezone,
    nextRunAt: row.next_run_at,
    tierCeiling: row.tier_ceiling,
    budget: budget.data,
    status: 'running',
    lastRunAt: row.last_run_at,
    lastResult: row.last_result,
    leaseToken: row.lease_token ?? '',
    leaseExpiresAt: row.lease_expires_at ?? '',
    attempts: row.attempts,
  };
}

export function createSupabaseAgentTaskRepository(
  supabase: SupabaseClient<Database>
): AgentTaskRepository {
  return {
    async create(input) {
      // The scheduler's columns (budget, status, attempts, lease, ceiling and
      // created_by) are set by the server's SECURITY DEFINER function; the
      // member only names the sentence, schedule and zone.
      const { data, error } = await supabase.rpc('create_agent_task', {
        p_kind: input.kind,
        p_prompt: input.prompt,
        p_schedule: input.schedule,
        p_timezone: input.timezone,
        p_next_run_at: input.nextRunAt.toISOString(),
      });
      if (error) throw repositoryFailure('agent.tasks.create', error);
      if (!data) throw repositoryFailure('agent.tasks.create', new Error('no task id returned'));
      return { id: data };
    },

    async timeZone(userId) {
      const { data, error } = await supabase
        .from('users')
        .select('timezone')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw repositoryFailure('agent.tasks.timeZone', error);
      return data?.timezone ?? null;
    },

    async lastSeenAt(userId) {
      const { data, error } = await supabase
        .from('users')
        .select('last_seen_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw repositoryFailure('agent.tasks.lastSeenAt', error);
      return data?.last_seen_at ?? null;
    },

    async reap() {
      const { data, error } = await supabase.rpc('reap_agent_tasks');
      if (error) throw repositoryFailure('agent.tasks.reap', error);
      return Number(data ?? 0);
    },

    async claimDue(limit, leaseSeconds, kinds) {
      const { data, error } = await supabase.rpc('claim_agent_tasks', {
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
        p_kinds: kinds ?? null,
      });
      if (error) throw repositoryFailure('agent.tasks.claimDue', error);

      return ((data ?? []) as TaskRow[]).filter((row) => Boolean(row.lease_token)).map(toClaimed);
    },

    async backlog(kinds) {
      const { data, error } = await supabase.rpc('agent_task_backlog', {
        p_kinds: kinds ?? null,
      });
      if (error) throw repositoryFailure('agent.tasks.backlog', error);

      const row = (Array.isArray(data) ? data[0] : null) as {
        due_count: number;
        oldest_due_at: string | null;
      } | null;
      return {
        dueCount: Number(row?.due_count ?? 0),
        oldestDueAt: row?.oldest_due_at ?? null,
      };
    },

    async memberPaused(userId) {
      const { data, error } = await supabase
        .from('users')
        .select('agent_tasks_paused')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw repositoryFailure('agent.tasks.memberPaused', error);
      return data?.agent_tasks_paused === true;
    },

    async usageForDay(userId) {
      const { data, error } = await supabase.rpc('agent_task_budget_used', {
        p_user_id: userId,
      });
      if (error) throw repositoryFailure('agent.tasks.usageForDay', error);

      const row = (Array.isArray(data) ? data[0] : null) as BudgetRow | null;
      return {
        tokens: Number(row?.tokens ?? 0),
        toolCalls: Number(row?.tool_calls ?? 0),
        remoteCalls: Number(row?.remote_calls ?? 0),
      };
    },

    async startRun(taskId, userId) {
      const { data, error } = await supabase
        .from('agent_task_runs')
        .insert({ task_id: taskId, user_id: userId })
        .select('id')
        .single();
      if (error) throw repositoryFailure('agent.tasks.startRun', error);
      return data.id;
    },

    async finishRun(runId, outcome) {
      const { error } = await supabase
        .from('agent_task_runs')
        .update({
          state: 'settled',
          finished_at: new Date().toISOString(),
          tokens: outcome.tokens,
          tool_calls: outcome.toolCalls,
          remote_calls: outcome.remoteCalls,
          message_id: outcome.messageId,
          result: outcome.result?.slice(0, 2000) ?? null,
        })
        .eq('id', runId);
      if (error) throw repositoryFailure('agent.tasks.finishRun', error);
    },

    async failRun(runId, outcome) {
      const { error } = await supabase
        .from('agent_task_runs')
        .update({
          state: 'failed',
          finished_at: new Date().toISOString(),
          tokens: outcome.tokens,
          tool_calls: outcome.toolCalls,
          remote_calls: outcome.remoteCalls,
          error: outcome.error.slice(0, 500),
        })
        .eq('id', runId);
      if (error) throw repositoryFailure('agent.tasks.failRun', error);
    },

    async completeTask(taskId, leaseToken, completion) {
      const { data, error } = await supabase
        .from('agent_tasks')
        .update({
          status: completion.nextRunAt ? 'active' : 'done',
          next_run_at: completion.nextRunAt ? completion.nextRunAt.toISOString() : null,
          last_run_at: new Date().toISOString(),
          last_result: completion.lastResult.slice(0, 2000),
          lease_token: null,
          lease_expires_at: null,
          attempts: 0,
        })
        .eq('id', taskId)
        .eq('lease_token', leaseToken)
        .eq('status', 'running')
        .select('id');

      if (error) throw repositoryFailure('agent.tasks.completeTask', error);
      return (data ?? []).length > 0;
    },

    async releaseTask(taskId, leaseToken, reason, attempts) {
      const { data, error } = await supabase
        .from('agent_tasks')
        .update({
          status: 'active',
          lease_token: null,
          lease_expires_at: null,
          last_result: reason.slice(0, 2000),
          // A release that never ran (the member paused between claim and run)
          // gives its attempt back; an error keeps it, because a retry that
          // failed is what the count exists to bound.
          ...(attempts === undefined ? {} : { attempts }),
        })
        .eq('id', taskId)
        .eq('lease_token', leaseToken)
        .eq('status', 'running')
        .select('id');

      if (error) throw repositoryFailure('agent.tasks.releaseTask', error);
      return (data ?? []).length > 0;
    },

    async failTask(taskId, leaseToken, reason) {
      const { data, error } = await supabase
        .from('agent_tasks')
        .update({
          status: 'failed',
          next_run_at: null,
          last_run_at: new Date().toISOString(),
          last_result: reason.slice(0, 2000),
          lease_token: null,
          lease_expires_at: null,
        })
        .eq('id', taskId)
        .eq('lease_token', leaseToken)
        .eq('status', 'running')
        .select('id');

      if (error) throw repositoryFailure('agent.tasks.failTask', error);
      return (data ?? []).length > 0;
    },
  };
}
