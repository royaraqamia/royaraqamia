import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { repositoryFailure } from '@/backend/shared/repository-error';
import type { ChatAgentActionStatus } from '@/shared/contracts/chat-agent-actions';

/**
 * The operator's read across members (#1450).
 *
 * This is the only place that knows which columns exist. Every select below is
 * explicit and stops at an id, a count, a fixed state or a sentence the member's
 * own screens already store. `question`, `partial_text`, `prompt`, `last_result`,
 * a memory's `text` and an action's `args`/`result` are never selected, so no
 * later mapper can leak them by accident. The client is the service role wired
 * in `backend/config`; nothing outside `backend/repositories` holds it.
 */

type TurnRow = {
  id: string;
  created_at: string;
  member_id: string;
  origin: string;
  state: string;
  attempts: number;
  error?: string | null;
};

type RunRow = {
  id: string;
  user_id: string;
  kind: string;
  status: string;
  lease_expires_at: string | null;
  attempts: number;
};

type LiveRunRow = {
  task_id: string;
  started_at: string;
  tokens: number;
  tool_calls: number;
  remote_calls: number;
};

type ActionRow = {
  id: string;
  created_at: string;
  tool: string;
  status: string;
  grant_id: string | null;
  tier: number | null;
};

type GrantRow = {
  id: string;
  user_id: string;
  tool_id: string;
  granted_at: string;
  granted_from: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

type TaskRow = {
  id: string;
  user_id: string;
  kind: string;
  status: string;
  schedule: string;
  timezone: string;
  next_run_at: string | null;
  last_run_at: string | null;
  attempts: number;
  tier_ceiling: number;
};

type CountResult = { count: number | null; error: { message: string } | null };

export interface AgentConsoleSourceTurn {
  id: string;
  createdAt: string;
  memberId: string;
  origin: string;
  state: string;
  attempts: number;
  error: string | null;
}

export interface AgentConsoleSourceRun {
  id: string;
  taskId: string;
  userId: string;
  kind: string;
  status: string;
  leaseExpiresAt: string | null;
  attempts: number;
  startedAt: string | null;
  tokens: number;
  toolCalls: number;
  remoteCalls: number;
}

export interface AgentConsoleSourceAction {
  id: string;
  createdAt: string;
  tool: string;
  outcome: ChatAgentActionStatus;
  causeGrantId: string | null;
  product: string;
  tier: number | null;
}

export interface AgentConsoleSourceMemberCost {
  userId: string;
  turnsToday: number;
  tokens: number;
  toolCalls: number;
  remoteCalls: number;
}

export interface AgentConsoleSource {
  paused: boolean;
  counts: {
    turns: number;
    failedTurns: number;
    turnsInFlight: number;
    actions: number;
    liveGrants: number;
    revokedGrants: number;
    tasks: number;
    runningTasks: number;
    memories: number;
    tokensToday: number;
    toolCallsToday: number;
    remoteCallsToday: number;
  };
  failedTurns: AgentConsoleSourceTurn[];
  inFlightTurns: AgentConsoleSourceTurn[];
  runs: AgentConsoleSourceRun[];
  actions: AgentConsoleSourceAction[];
  grants: GrantRow[];
  tasks: TaskRow[];
  members: AgentConsoleSourceMemberCost[];
}

export interface AgentConsoleRepository {
  /** The deployment-wide operator stop, read before a sweep claims anything. */
  paused(): Promise<boolean>;
  snapshot(limit: number): Promise<AgentConsoleSource>;
  setPaused(paused: boolean): Promise<void>;
  revokeGrant(id: string): Promise<boolean>;
}

function toTurn(row: TurnRow): AgentConsoleSourceTurn {
  return {
    id: row.id,
    createdAt: row.created_at,
    memberId: row.member_id,
    origin: row.origin,
    state: row.state,
    attempts: row.attempts,
    error: row.error ?? null,
  };
}

async function counted(request: PromiseLike<CountResult>, operation: string): Promise<number> {
  const { count, error } = await request;
  if (error) throw repositoryFailure(operation, error);
  return count ?? 0;
}

type SpendRow = {
  tokens?: number | null;
  tool_calls?: number | null;
  remote_calls?: number | null;
};

function toSpend(row: SpendRow | null | undefined) {
  return {
    tokens: row?.tokens ?? 0,
    toolCalls: row?.tool_calls ?? 0,
    remoteCalls: row?.remote_calls ?? 0,
  };
}

/** At most a dozen meters: a per-member read must not become an unbounded scan. */
const MEMBER_LIMIT = 12;

export function createSupabaseAgentConsoleRepository(
  supabase: SupabaseClient<Database>
): AgentConsoleRepository {
  async function paused(): Promise<boolean> {
    const { data, error } = await supabase
      .from('app_settings')
      .select('agent_runs_paused')
      .eq('id', true)
      .maybeSingle();
    if (error) throw repositoryFailure('agent.console.paused', error);
    return data?.agent_runs_paused ?? false;
  }

  return {
    paused,

    async snapshot(limit) {
      const [
        operatorPaused,
        turns,
        failedTurns,
        turnsInFlight,
        actions,
        liveGrants,
        revokedGrants,
        tasks,
        runningTasks,
        memories,
        dayCost,
        failedRows,
        inFlightRows,
        taskRows,
        runningTaskRows,
        actionRows,
        grantRows,
      ] = await Promise.all([
        paused(),
        counted(
          supabase.from('agent_turns').select('id', { count: 'exact', head: true }),
          'agent.console.turns'
        ),
        counted(
          supabase
            .from('agent_turns')
            .select('id', { count: 'exact', head: true })
            .eq('state', 'failed'),
          'agent.console.failedTurns'
        ),
        counted(
          supabase
            .from('agent_turns')
            .select('id', { count: 'exact', head: true })
            .in('state', ['queued', 'running']),
          'agent.console.turnsInFlight'
        ),
        counted(
          supabase.from('chat_agent_actions').select('id', { count: 'exact', head: true }),
          'agent.console.actions'
        ),
        counted(
          supabase
            .from('agent_tool_grants')
            .select('id', { count: 'exact', head: true })
            .is('revoked_at', null),
          'agent.console.liveGrants'
        ),
        counted(
          supabase
            .from('agent_tool_grants')
            .select('id', { count: 'exact', head: true })
            .not('revoked_at', 'is', null),
          'agent.console.revokedGrants'
        ),
        counted(
          supabase.from('agent_tasks').select('id', { count: 'exact', head: true }),
          'agent.console.tasks'
        ),
        counted(
          supabase
            .from('agent_tasks')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'running'),
          'agent.console.runningTasks'
        ),
        counted(
          supabase
            .from('agent_memories')
            .select('id', { count: 'exact', head: true })
            .is('deleted_at', null),
          'agent.console.memories'
        ),
        supabase.rpc('agent_task_budget_used', { p_user_id: null }),
        supabase
          .from('agent_turns')
          .select('id,created_at,member_id,origin,state,attempts,error')
          .eq('state', 'failed')
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('agent_turns')
          .select('id,created_at,member_id,origin,state,attempts')
          .in('state', ['queued', 'running'])
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('agent_tasks')
          .select(
            'id,user_id,kind,status,schedule,timezone,next_run_at,last_run_at,attempts,tier_ceiling'
          )
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('agent_tasks')
          .select('id,user_id,kind,status,lease_expires_at,attempts')
          .eq('status', 'running')
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('chat_agent_actions')
          .select('id,created_at,tool,status,grant_id,tier')
          .order('created_at', { ascending: false })
          .limit(limit),
        supabase
          .from('agent_tool_grants')
          .select('id,user_id,tool_id,granted_at,granted_from,last_used_at,revoked_at')
          .order('granted_at', { ascending: false })
          .limit(limit),
      ]);

      for (const result of [
        dayCost,
        failedRows,
        inFlightRows,
        taskRows,
        runningTaskRows,
        actionRows,
        grantRows,
      ]) {
        if (result.error) throw repositoryFailure('agent.console.list', result.error);
      }

      const runningIds = (runningTaskRows.data ?? []).map((row) => row.id);
      const liveRunsResult = runningIds.length
        ? await supabase
            .from('agent_task_runs')
            .select('task_id,started_at,tokens,tool_calls,remote_calls')
            .eq('state', 'running')
            .in('task_id', runningIds)
            .limit(limit * 2)
        : null;
      if (liveRunsResult?.error)
        throw repositoryFailure('agent.console.liveRuns', liveRunsResult.error);
      const liveRuns: LiveRunRow[] = liveRunsResult?.data ?? [];
      const runByTask = new Map<string, LiveRunRow>();
      for (const row of liveRuns) {
        if (!runByTask.has(row.task_id)) runByTask.set(row.task_id, row);
      }

      const memberIds = [
        ...new Set([
          ...(runningTaskRows.data ?? []).map((row) => row.user_id),
          ...(taskRows.data ?? []).map((row) => row.user_id),
          ...(failedRows.data ?? []).map((row) => row.member_id),
          ...(grantRows.data ?? []).map((row) => row.user_id),
        ]),
      ].slice(0, MEMBER_LIMIT);

      const members = await Promise.all(
        memberIds.map(async (userId): Promise<AgentConsoleSourceMemberCost> => {
          const [budget, allowance] = await Promise.all([
            supabase.rpc('agent_task_budget_used', { p_user_id: userId }),
            supabase.rpc('chat_agent_allowance', { p_user_id: userId }),
          ]);
          const spend = toSpend(budget.data?.[0]);
          return {
            userId,
            turnsToday: allowance.data?.[0]?.member_used ?? 0,
            tokens: spend.tokens,
            toolCalls: spend.toolCalls,
            remoteCalls: spend.remoteCalls,
          };
        })
      );

      const deploymentSpend = toSpend(dayCost.data?.[0]);

      return {
        paused: operatorPaused,
        counts: {
          turns,
          failedTurns,
          turnsInFlight,
          actions,
          liveGrants,
          revokedGrants,
          tasks,
          runningTasks,
          memories,
          tokensToday: deploymentSpend.tokens,
          toolCallsToday: deploymentSpend.toolCalls,
          remoteCallsToday: deploymentSpend.remoteCalls,
        },
        failedTurns: (failedRows.data ?? []).map(toTurn),
        inFlightTurns: (inFlightRows.data ?? []).map(toTurn),
        runs: (runningTaskRows.data ?? []).map((row: RunRow): AgentConsoleSourceRun => {
          const live = runByTask.get(row.id);
          return {
            id: row.id,
            taskId: row.id,
            userId: row.user_id,
            kind: row.kind,
            status: row.status,
            leaseExpiresAt: row.lease_expires_at,
            attempts: row.attempts,
            startedAt: live?.started_at ?? null,
            tokens: live?.tokens ?? 0,
            toolCalls: live?.tool_calls ?? 0,
            remoteCalls: live?.remote_calls ?? 0,
          };
        }),
        actions: (actionRows.data ?? []).map((row: ActionRow): AgentConsoleSourceAction => ({
          id: row.id,
          createdAt: row.created_at,
          tool: row.tool,
          outcome: row.status as ChatAgentActionStatus,
          causeGrantId: row.grant_id,
          product: '',
          tier: row.tier,
        })),
        grants: grantRows.data ?? [],
        tasks: taskRows.data ?? [],
        members,
      };
    },

    async setPaused(next) {
      const { error } = await supabase
        .from('app_settings')
        .update({ agent_runs_paused: next })
        .eq('id', true);
      if (error) throw repositoryFailure('agent.console.pause', error);
    },

    async revokeGrant(id) {
      const { data, error } = await supabase
        .from('agent_tool_grants')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', id)
        .is('revoked_at', null)
        .select('id');
      if (error) throw repositoryFailure('agent.console.revoke', error);
      return (data?.length ?? 0) > 0;
    },
  };
}
