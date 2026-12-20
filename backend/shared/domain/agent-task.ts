import type { AgentTaskBudget, AgentTaskKind } from '@/shared/contracts/agent-tasks';

/**
 * The runner's own vocabulary: the row it claims, the budget it meters and the
 * three ceilings that bound a run (ADR-0184 decisions 2, 4 and 6, #1444).
 *
 * The per-run ceiling is on the task row and is the member's; the per-member day
 * and the deployment's day are the deployment's, and both are sums over
 * `agent_task_runs` rather than counters this module keeps in memory. A second
 * runner therefore cannot spend a member's day by starting from zero.
 */

/** The three numbers a run may spend, by scope. */
export type AgentTaskBudgetKey = keyof AgentTaskBudget;

/** A claimed row: the lease fields are present because the claim set them. */
export interface ClaimedAgentTask {
  id: string;
  userId: string;
  kind: AgentTaskKind;
  prompt: string;
  schedule: string;
  timezone: string;
  nextRunAt: string | null;
  tierCeiling: number;
  budget: AgentTaskBudget;
  status: 'running';
  lastRunAt: string | null;
  lastResult: string | null;
  /** The claim that owns this row for the length of the lease. */
  leaseToken: string;
  leaseExpiresAt: string;
  /** The claim number: 1 is the first run, 3 is the last attempt. */
  attempts: number;
}

export interface AgentTaskUsage {
  tokens: number;
  toolCalls: number;
  remoteCalls: number;
}

/** How many times one run may be claimed: the first attempt and two retries. */
export const AGENT_TASK_MAX_ATTEMPTS = 3;

/** How long a claim holds a row. A run is capped well under this. */
export const AGENT_TASK_LEASE_SECONDS = 300;

/**
 * How many rows one claim statement asks for. A drain loops batches until the
 * due set is empty or its tick budget is spent (#2676).
 */
export const AGENT_TASK_SWEEP_LIMIT = 5;

/** How many due rows one drain tick claims before yielding. */
export const AGENT_TASK_TICK_BUDGET = 100;

/**
 * How long the long-lived worker gives one model-bearing run. It stays under
 * AGENT_TASK_LEASE_SECONDS so a slow provider cannot outlive its claim.
 */
export const AGENT_TASK_WORKER_RUN_MS = 240_000;

/** How often the worker's reminder lane checks for due work when idle. */
export const AGENT_TASK_WORKER_POLL_MS = 15_000;

/** How many model-bearing task runs one worker process executes at once. */
export const AGENT_TASK_WORKER_POOL = 2;

/** How often the worker reaps expired leases and stale run records when idle. */
export const AGENT_TASK_REAP_INTERVAL_MS = 5 * 60_000;

/**
 * What one member's runs may spend in one Damascus day (ADR-0093's day). It is
 * deliberately generous enough for a handful of real runs and small enough that
 * a loop cannot bill the month's allowance in an afternoon.
 */
export const AGENT_TASK_MEMBER_DAY_BUDGET: AgentTaskBudget = {
  tokens: 60_000,
  toolCalls: 30,
  remoteCalls: 10,
};

/** What every member's runs together may spend in one Damascus day. */
export const AGENT_TASK_DEPLOYMENT_DAY_BUDGET: AgentTaskBudget = {
  tokens: 400_000,
  toolCalls: 200,
  remoteCalls: 60,
};

/**
 * The line a spent budget leaves in the digest. It is a sentence, not an error:
 * the member sees what happened and the turn's failure path is not used
 * (ADR-0184 decision 6).
 */
export const AGENT_TASK_BUDGET_SPENT = 'توقف هذا التشغيل لأن ميزانيته استُهلكت.';

/**
 * What the model is told when it names a tool above the run's ceiling. The
 * executor writes this answer instead of proposing or running the call
 * (ADR-0184 decision 4); the prompt says the same thing as a second defence.
 */
export const AGENT_TASK_TIER_REFUSED =
  'هذه الأداة تتجاوز سقف التشغيل المجدول، فلم تُنفَّذ ولم تُعرض على العضو.';

/**
 * A run has no eyes even when a snapshot was attached to its task (ADR-0184,
 * decision 3, #1447). The executor answers this to `get_screen_context`; no
 * screen text or tool declaration reaches the model either way.
 */
export const AGENT_TASK_SCREEN_REFUSED = 'التشغيل المجدول لا يرى صفحة، فلم تُقرأ لقطتها.';

/** What a reminder whose sentence is empty says instead. A row cannot be empty. */
export const AGENT_TASK_EMPTY_REMINDER = 'تذكير بلا نص.';

/** The notification title a reminder's push carries (ADR-0184, decision 9). */
export const AGENT_REMINDER_PUSH_TITLE = 'تذكير';

/**
 * A reminder run's budget: it needs no provider call, no tool and no remote
 * app, so the three numbers are zero and the row says so (ADR-0184, decision 8).
 */
export const AGENT_REMINDER_BUDGET: AgentTaskBudget = {
  tokens: 0,
  toolCalls: 0,
  remoteCalls: 0,
};

/** What a creation path says when the member's time cannot be named. */
export const AGENT_REMINDER_TIME_INVALID = 'لم أستطع تحديد هذا الوقت؛ اختر وقتاً آخر.';

/** A run that could not open the member's session; the lease retries it. */
export const AGENT_TASK_NO_SESSION = 'تعذّر فتح جلسة العضو لهذه المهمة.';

/** What a run leaves when it failed on its last attempt. */
export const AGENT_TASK_FAILED = 'تعذّر إكمال هذه المهمة بعد ثلاث محاولات.';

/**
 * The digest's own lines (ADR-0184 decision 5, #1446). They are written by the
 * server, not left to the model: a refusal and an effect that cannot be undone
 * must survive a model that forgot to mention them. The digest is still one
 * ordinary message in the assistant thread, with the cards drawn under it.
 */
export const AGENT_TASK_DIGEST_CHANGED = 'ما نُفِّذ:';
export const AGENT_TASK_DIGEST_REFUSED = 'ما رُفض:';
export const AGENT_TASK_DIGEST_NO_UNDO = 'لا يمكن التراجع عن:';
export const AGENT_TASK_DID_NOTHING = 'لم يحدث شيء في هذا التشغيل.';
export const AGENT_TASK_UNDO_UNAVAILABLE = 'لا يمكن التراجع عن هذا التأثير.';
export const AGENT_TASK_UNDO_DONE = 'تم التراجع عن هذا التأثير.';

/**
 * The run's meter.
 *
 * Every method returns whether the run may still continue: a provider call that
 * would cross the token ceiling is refused *before* it is made, and a tool call
 * that would cross its count is answered with a limit line rather than run. The
 * token number is the turn's own four-characters-a-token estimate, added once per
 * provider call, which is how the provider bills it.
 */
export interface AgentTaskMeter {
  readonly limit: AgentTaskBudget;
  readonly used: AgentTaskBudget;
  /** Adds an estimated prompt cost. False when the run must stop. */
  spendTokens(count: number): boolean;
  /** Counts one tool call. False when the run must stop. */
  spendToolCall(): boolean;
  /** Counts one call to an app or service we do not own. */
  spendRemoteCall(): boolean;
  /** The ceiling that was crossed, or null while the run has room. */
  exhausted(): AgentTaskBudgetKey | null;
}

export function createAgentTaskMeter(limit: AgentTaskBudget): AgentTaskMeter {
  const used: AgentTaskUsage = { tokens: 0, toolCalls: 0, remoteCalls: 0 };
  let spent: AgentTaskBudgetKey | null = null;

  const add = (key: AgentTaskBudgetKey, count: number): boolean => {
    if (spent) return false;
    if (used[key] + count > limit[key]) {
      spent = key;
      return false;
    }
    used[key] += count;
    return true;
  };

  return {
    limit,
    used,
    spendTokens: (count) => add('tokens', Math.max(0, count)),
    spendToolCall: () => add('toolCalls', 1),
    spendRemoteCall: () => add('remoteCalls', 1),
    exhausted: () => spent,
  };
}

/** The first ceiling `used` has reached or crossed, or null. */
export function reachedBudget(
  used: AgentTaskUsage,
  limit: AgentTaskBudget
): AgentTaskBudgetKey | null {
  for (const key of ['tokens', 'toolCalls', 'remoteCalls'] as const) {
    if (used[key] >= limit[key]) return key;
  }
  return null;
}

/** What is left of a day's ceiling, never below zero. */
export function remainingBudget(limit: AgentTaskBudget, used: AgentTaskUsage): AgentTaskBudget {
  return {
    tokens: Math.max(0, limit.tokens - used.tokens),
    toolCalls: Math.max(0, limit.toolCalls - used.toolCalls),
    remoteCalls: Math.max(0, limit.remoteCalls - used.remoteCalls),
  };
}

/**
 * The budget one run actually receives: the task's stored budget clamped by
 * both day ceilings. A forged or legacy row can name any per-run number, but
 * one run can never spend past the member's remaining day or the deployment's.
 */
export function clampTaskBudget(
  taskBudget: AgentTaskBudget,
  remainingMemberDay: AgentTaskBudget,
  remainingDeploymentDay: AgentTaskBudget
): AgentTaskBudget {
  return {
    tokens: Math.min(taskBudget.tokens, remainingMemberDay.tokens, remainingDeploymentDay.tokens),
    toolCalls: Math.min(
      taskBudget.toolCalls,
      remainingMemberDay.toolCalls,
      remainingDeploymentDay.toolCalls
    ),
    remoteCalls: Math.min(
      taskBudget.remoteCalls,
      remainingMemberDay.remoteCalls,
      remainingDeploymentDay.remoteCalls
    ),
  };
}
