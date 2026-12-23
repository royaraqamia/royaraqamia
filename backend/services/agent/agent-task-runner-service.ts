import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  AgentTaskBacklog,
  AgentTaskRepository,
} from '@/backend/repositories/agent/agent-task-repository';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import type { ChatAgentService } from '@/backend/services/chat/chat-agent-service';
import type { ChatService } from '@/backend/services/chat/chat-service';
import { logger } from '@/backend/shared/logger';
import {
  nextRunAt,
  type AgentTaskBudget,
  type AgentTaskKind,
} from '@/shared/contracts/agent-tasks';
import type { PushPayload } from '@/shared/contracts/push';
import { isOnline } from '@/shared/presence';
import {
  AGENT_REMINDER_BUDGET,
  AGENT_REMINDER_PUSH_TITLE,
  AGENT_TASK_BUDGET_SPENT,
  AGENT_TASK_DEPLOYMENT_DAY_BUDGET,
  AGENT_TASK_EMPTY_REMINDER,
  AGENT_TASK_FAILED,
  AGENT_TASK_LEASE_SECONDS,
  AGENT_TASK_MAX_ATTEMPTS,
  AGENT_TASK_MEMBER_DAY_BUDGET,
  AGENT_TASK_NO_SESSION,
  AGENT_TASK_SWEEP_LIMIT,
  AGENT_TASK_TICK_BUDGET,
  AGENT_TASK_WORKER_RUN_MS,
  clampTaskBudget,
  createAgentTaskMeter,
  reachedBudget,
  remainingBudget,
  type ClaimedAgentTask,
} from '@/backend/shared/domain/agent-task';

/** The address a scheduled run's tools see. It is never a browser's. */
const SWEEP_IP = 'scheduler';

/**
 * The HTTP fallback is one cron call. It has the platform's 60-second ceiling,
 * and a model run already owns most of it, so the last fifteen seconds are not
 * enough to start another one. The worker passes `deadlineMs: null` because it
 * has no request lifetime to fit into.
 */
const SWEEP_DEADLINE_MS = 50_000;
const MIN_MODEL_RUN_MS = 15_000;

/** What one drain tick may do: its budget, batch size and lease. */
export interface AgentTaskRunnerLimits {
  memberDay: AgentTaskBudget;
  deploymentDay: AgentTaskBudget;
  /** Rows one tick may claim before yielding. */
  sweep: number;
  /** Rows one claim statement asks for. */
  batch: number;
  leaseSeconds: number;
}

/** What one drain tick is restricted to. */
export interface AgentTaskRunOptions {
  /** Restrict the tick to these task kinds; absent means every kind. */
  kinds?: AgentTaskKind[];
  /** Rows this tick may claim; defaults to the runner's tick budget. */
  maxRows?: number;
  /**
   * How long this tick may take, in milliseconds from now. `null` means the
   * tick is worker-owned and has no request deadline.
   */
  deadlineMs?: number | null;
}

export interface AgentTaskRunnerDeps {
  tasks: AgentTaskRepository;
  /**
   * The deployment's own stop (ADR-0184 decision 7). Read once before any claim,
   * so a stopped deployment answers without taking a lease or spending a row.
   */
  paused: boolean;
  /**
   * The console's runtime stop (ADR-0184 decision 7, #1450). Read at the start
   * of every sweep, so a toggle needs no redeploy. A read failure is treated as
   * stopped: an unattended run has no witness, so it never proceeds on an
   * unknown operator flag.
   */
  operatorPaused?: () => Promise<boolean>;
  /** The member's session, minted for the run and released afterwards. */
  openSession(userId: string): Promise<AgentTurnSession | null>;
  /** The member's own client, for the assistant thread the digest lives in. */
  chats(supabase: SupabaseClient<Database>): Pick<ChatService, 'startAssistantThread'>;
  /** The assistant, over the same session, so every read runs under RLS. */
  agent(supabase: SupabaseClient<Database>): Pick<ChatAgentService, 'scheduledRun' | 'say'>;
  /**
   * The phone, for a reminder that lands while the member is away (ADR-0184,
   * decision 9). Best effort by contract: the thread is the delivery and this
   * is the nudge, so a failed push is logged and the run still finishes.
   */
  notify(userId: string, payload: PushPayload): Promise<void>;
  /**
   * The member's linked Telegram chat (ADR 0301): opt-in delivery of the same
   * line the thread gets. Best effort like push: a failure never fails a run.
   */
  notifyTelegram?(userId: string, body: string): Promise<boolean>;
  now?(): Date;
  limits?: Partial<AgentTaskRunnerLimits>;
}

export interface AgentTaskSweepResult {
  /** The deployment's operator flag was set: nothing was claimed. */
  paused: boolean;
  /** Task rows the reaper failed because their last lease lapsed. */
  reaped: number;
  /** Due rows this sweep claimed. */
  claimed: number;
  /** Tasks that finished, with or without a digest. */
  ran: number;
  /** Tasks that ended on their last attempt, or whose digest could not be written. */
  failed: number;
  /** Claims released for another sweep. */
  skipped: number;
  /** Due rows in this tick's scope when it started. */
  dueAtStart: number;
  /** Due rows still waiting when the tick ended. */
  dueAfter: number;
  /** When the oldest still-due row was due, or null when none remain. */
  oldestDueAt: string | null;
  /** How overdue that oldest row is, in whole seconds. */
  oldestDueAgeSeconds: number | null;
  /** What stopped the sweep before its batch was full. */
  stopped: 'deployment-budget' | 'deadline' | 'tick-budget' | null;
}

/**
 * One drain tick of the scheduled-run queue (ADR-0184 decisions 2, 4, 6 and 7,
 * #1444, #2676).
 *
 * The long-lived turn worker runs reminders on their own lane and model-bearing
 * runs on a worker lane, each calling this tick in bounded batches until its
 * due set is empty or its budget is spent. The HTTP cron remains a fallback and
 * uses the same tick with a request deadline. Reaping and both operator stops
 * run once per tick; every claim is one database function, so concurrent ticks
 * never receive the same row.
 *
 * A run is the member speaking to their own assistant without watching. It
 * therefore has three ceilings the interactive turn does not: the task's tier
 * ceiling (never above 1), the run's budget, and the member's day. A spent
 * budget is a sentence in the digest, not an exception.
 */
export class AgentTaskRunnerService {
  constructor(private readonly deps: AgentTaskRunnerDeps) {}

  /** Abandoned work is reaped even when no due row brought a full tick. */
  async reap(): Promise<number> {
    return this.deps.tasks.reap();
  }

  /** The lightweight idle probe a worker lane makes before a full tick. */
  async backlog(kinds?: AgentTaskKind[]): Promise<AgentTaskBacklog> {
    return this.deps.tasks.backlog(kinds);
  }

  async run(options: AgentTaskRunOptions = {}): Promise<AgentTaskSweepResult> {
    const limits: AgentTaskRunnerLimits = {
      memberDay: this.deps.limits?.memberDay ?? AGENT_TASK_MEMBER_DAY_BUDGET,
      deploymentDay: this.deps.limits?.deploymentDay ?? AGENT_TASK_DEPLOYMENT_DAY_BUDGET,
      sweep: this.deps.limits?.sweep ?? AGENT_TASK_TICK_BUDGET,
      batch: this.deps.limits?.batch ?? AGENT_TASK_SWEEP_LIMIT,
      leaseSeconds: this.deps.limits?.leaseSeconds ?? AGENT_TASK_LEASE_SECONDS,
    };

    const result: AgentTaskSweepResult = {
      paused: false,
      reaped: 0,
      claimed: 0,
      ran: 0,
      failed: 0,
      skipped: 0,
      dueAtStart: 0,
      dueAfter: 0,
      oldestDueAt: null,
      oldestDueAgeSeconds: null,
      stopped: null,
    };

    // Both operator stops are answered before anything is claimed, which is
    // what "the cron answers without claiming" means (ADR-0184 decision 7).
    // The env flag is still a second stop. An unreadable console row answers as
    // stopped: no witness is present to safe an unattended run.
    const consoleStop = this.deps.operatorPaused
      ? await this.deps.operatorPaused().catch(() => true)
      : false;
    if (this.deps.paused || consoleStop) {
      return { ...result, paused: true };
    }

    const clock = () => (this.deps.now?.() ?? new Date()).getTime();
    const deadlineMs = options.deadlineMs === undefined ? SWEEP_DEADLINE_MS : options.deadlineMs;
    const deadline = deadlineMs === null ? null : clock() + deadlineMs;
    const maxRows = Math.max(1, options.maxRows ?? limits.sweep);

    result.reaped = await this.deps.tasks.reap();

    const before = await this.deps.tasks.backlog(options.kinds);
    result.dueAtStart = before.dueCount;
    this.applyBacklog(result, before, clock());

    // The deployment's day is read before the first claim: a deployment that
    // has spent its budget should not take a lease it cannot run.
    const deploymentUsed = await this.deps.tasks.usageForDay(null);
    if (reachedBudget(deploymentUsed, limits.deploymentDay)) {
      result.stopped = 'deployment-budget';
      return result;
    }

    while (result.claimed < maxRows) {
      if (deadline !== null && clock() >= deadline - MIN_MODEL_RUN_MS) {
        result.stopped = 'deadline';
        break;
      }

      const batchLimit = Math.min(limits.batch, maxRows - result.claimed);
      const batch = await this.deps.tasks.claimDue(batchLimit, limits.leaseSeconds, options.kinds);
      if (batch.length === 0) break;

      let stop = false;
      for (let index = 0; index < batch.length; index += 1) {
        const task = batch[index]!;

        // A reminder needs no provider call, so the deadline is about model
        // runs only. A task that would need one is released for the next tick
        // rather than killed in the middle of its lease.
        if (
          task.kind !== 'reminder' &&
          deadline !== null &&
          clock() >= deadline - MIN_MODEL_RUN_MS
        ) {
          await this.releaseUnstarted(batch.slice(index));
          result.stopped = 'deadline';
          stop = true;
          break;
        }

        result.claimed += 1;
        const outcome = await this.runOne(task, limits, deadline, clock);
        if (outcome === 'ran') result.ran += 1;
        else if (outcome === 'failed') result.failed += 1;
        else result.skipped += 1;

        // The run just finished wrote its spend, so the deployment's day is
        // read again before another row is leased.
        const spentNow = await this.deps.tasks.usageForDay(null);
        if (reachedBudget(spentNow, limits.deploymentDay)) {
          await this.releaseUnstarted(batch.slice(index + 1));
          result.stopped = 'deployment-budget';
          stop = true;
          break;
        }

        if (deadline !== null && clock() >= deadline) {
          await this.releaseUnstarted(batch.slice(index + 1));
          result.stopped = 'deadline';
          stop = true;
          break;
        }

        if (result.claimed >= maxRows) {
          await this.releaseUnstarted(batch.slice(index + 1));
          result.stopped = 'tick-budget';
          stop = true;
          break;
        }
      }

      if (stop) break;
      if (batch.length < batchLimit) break;
    }

    if (result.stopped === null && deadline !== null && clock() >= deadline - MIN_MODEL_RUN_MS) {
      result.stopped = 'deadline';
    }

    const after = await this.deps.tasks.backlog(options.kinds);
    this.applyBacklog(result, after, clock());
    return result;
  }

  /** Writes one backlog reading into the tick result, with its age. */
  private applyBacklog(
    result: AgentTaskSweepResult,
    backlog: { dueCount: number; oldestDueAt: string | null },
    nowMs: number
  ): void {
    result.dueAfter = backlog.dueCount;
    result.oldestDueAt = backlog.oldestDueAt;
    const dueAt = backlog.oldestDueAt ? Date.parse(backlog.oldestDueAt) : Number.NaN;
    result.oldestDueAgeSeconds = Number.isNaN(dueAt)
      ? null
      : Math.max(0, Math.floor((nowMs - dueAt) / 1000));
  }

  /** Gives back the claim on rows a tick did not start. */
  private async releaseUnstarted(tasks: ClaimedAgentTask[]): Promise<void> {
    for (const task of tasks) {
      await this.deps.tasks
        .releaseTask(
          task.id,
          task.leaseToken,
          'يُعاد في الدفعة القادمة.',
          Math.max(0, task.attempts - 1)
        )
        .catch((error: unknown) => {
          logger.warn('Scheduled task claim could not be released', {
            task: task.id,
            error: String(error),
          });
        });
    }
  }

  private async runOne(
    task: ClaimedAgentTask,
    limits: AgentTaskRunnerLimits,
    deadline: number | null,
    clock: () => number
  ): Promise<'ran' | 'failed' | 'skipped'> {
    // The claim already excludes a paused member's rows, but a pause may land
    // between the claim and this read. It is the member's own stop, so the row is
    // released without spending an attempt's work.
    if (await this.deps.tasks.memberPaused(task.userId).catch(() => false)) {
      // The claim's attempt is given back: no run happened, and a pause is not
      // a failure the retry count should ever reach.
      await this.deps.tasks.releaseTask(
        task.id,
        task.leaseToken,
        'أوقف العضو مهامه.',
        Math.max(0, task.attempts - 1)
      );
      return 'skipped';
    }

    const runId = await this.deps.tasks.startRun(task.id, task.userId);
    // A reminder spends nothing and never reaches the meter; its failure path
    // still reports zeroes rather than trusting a stored budget on the row.
    let meter = createAgentTaskMeter(AGENT_REMINDER_BUDGET);

    const session = await this.deps.openSession(task.userId);
    if (!session) {
      // Transient by nature: the row is released and the lease retries it. The
      // run record says why, so a session outage is visible to the operator. The
      // third one ends the task like any other failure, or the row would sit
      // `active` at attempts 3 and never be claimed again.
      await this.deps.tasks.failRun(runId, {
        tokens: 0,
        toolCalls: 0,
        remoteCalls: 0,
        error: AGENT_TASK_NO_SESSION,
      });

      if (task.attempts >= AGENT_TASK_MAX_ATTEMPTS) {
        await this.deps.tasks.failTask(task.id, task.leaseToken, AGENT_TASK_NO_SESSION);
        return 'failed';
      }

      await this.deps.tasks.releaseTask(task.id, task.leaseToken, AGENT_TASK_NO_SESSION);
      return 'skipped';
    }

    try {
      const chats = this.deps.chats(session.supabase);
      const agent = this.deps.agent(session.supabase);
      const { conversationId } = await chats.startAssistantThread(task.userId, null);

      // A reminder is a run with no tools (ADR-0184 decision 8): the member's
      // own sentence is delivered verbatim, so the provider being down cannot
      // lose the one kind of run that needs nothing from it. It also spends
      // nothing, so a member day another run already spent is not its ceiling.
      if (task.kind === 'reminder') {
        const body = task.prompt.trim() || AGENT_TASK_EMPTY_REMINDER;
        const said = await agent.say(conversationId, body);
        // The thread is delivery; the phone is the nudge for a member who is
        // not here. It runs after the message exists, so the push can never
        // announce a line the thread does not hold (decision 9).
        await this.ring(task, conversationId, body);
        await this.telegram(task.userId, body);
        await this.deps.tasks.finishRun(runId, {
          tokens: 0,
          toolCalls: 0,
          remoteCalls: 0,
          messageId: said.id,
          result: body,
        });
        await this.complete(task, body);
        return 'ran';
      }

      const memberUsed = await this.deps.tasks.usageForDay(task.userId);
      if (reachedBudget(memberUsed, limits.memberDay)) {
        // The member's day is spent, so the run does not call the model at all.
        // It still leaves the line decision 6 asks for, then moves the schedule
        // forward as a finished run.
        const said = await agent.say(conversationId, AGENT_TASK_BUDGET_SPENT);
        await this.deps.tasks.finishRun(runId, {
          tokens: 0,
          toolCalls: 0,
          remoteCalls: 0,
          messageId: said.id,
          result: AGENT_TASK_BUDGET_SPENT,
        });
        await this.complete(task, AGENT_TASK_BUDGET_SPENT);
        return 'ran';
      }

      // A stored budget is not trusted on its own: clamp it to what the
      // member and the deployment have left today before the first provider
      // or tool call, so one run can never cross either daily ceiling.
      const deploymentUsed = await this.deps.tasks.usageForDay(null);
      meter = createAgentTaskMeter(
        clampTaskBudget(
          task.budget,
          remainingBudget(limits.memberDay, memberUsed),
          remainingBudget(limits.deploymentDay, deploymentUsed)
        )
      );

      let digestId: string | null = null;
      let digest = '';

      for await (const event of agent.scheduledRun(
        task.userId,
        conversationId,
        {
          prompt: task.prompt,
          kind: task.kind,
          ceiling: task.tierCeiling,
          meter,
          timeoutMs:
            deadline === null
              ? AGENT_TASK_WORKER_RUN_MS
              : Math.max(1_000, deadline - clock() - 5_000),
        },
        {
          supabase: session.supabase,
          ip: SWEEP_IP,
        }
      )) {
        if (event.type === 'done') {
          digestId = event.message.id;
          digest = event.message.body ?? '';
        }
      }

      const result = digest.trim() || (meter.exhausted() ? AGENT_TASK_BUDGET_SPENT : 'تم التشغيل.');
      await this.deps.tasks.finishRun(runId, {
        tokens: meter.used.tokens,
        toolCalls: meter.used.toolCalls,
        remoteCalls: meter.used.remoteCalls,
        messageId: digestId,
        result,
      });
      await this.complete(task, result);
      await this.telegram(task.userId, result);
      return 'ran';
    } catch (error) {
      await this.fail(task, runId, session, meter, error);
      return 'failed';
    } finally {
      await session.release();
    }
  }

  /**
   * A claim is a lease on a row and an attempt in the task's count. The first
   * two failures release it for another sweep; the third ends it. A failure on
   * the last attempt also leaves one line in the thread, because a run that
   * stops silently is indistinguishable from one that never happened
   * (ADR-0184 decision 5).
   */
  private async fail(
    task: ClaimedAgentTask,
    runId: string,
    session: AgentTurnSession,
    meter: ReturnType<typeof createAgentTaskMeter>,
    error: unknown
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error).slice(0, 500);
    logger.warn('Scheduled task run failed', {
      task: task.id,
      attempts: task.attempts,
      error: reason,
    });

    await this.deps.tasks
      .failRun(runId, {
        tokens: meter.used.tokens,
        toolCalls: meter.used.toolCalls,
        remoteCalls: meter.used.remoteCalls,
        error: reason,
      })
      .catch((failure: unknown) => {
        logger.warn('Scheduled task run record could not be closed', {
          task: task.id,
          error: String(failure),
        });
      });

    const lastAttempt = task.attempts >= AGENT_TASK_MAX_ATTEMPTS;
    if (lastAttempt) {
      await this.deps.tasks.failTask(task.id, task.leaseToken, AGENT_TASK_FAILED);
      await this.notice(task, session, AGENT_TASK_FAILED);
      return;
    }

    await this.deps.tasks.releaseTask(task.id, task.leaseToken, reason);
  }

  /** A last-attempt line, best effort: the task's own failure is already recorded. */
  private async notice(
    task: ClaimedAgentTask,
    session: AgentTurnSession,
    body: string
  ): Promise<void> {
    try {
      const chats = this.deps.chats(session.supabase);
      const { conversationId } = await chats.startAssistantThread(task.userId, null);
      await this.deps.agent(session.supabase).say(conversationId, body);
    } catch (error) {
      logger.warn('Scheduled task failure notice could not be written', {
        task: task.id,
        error: String(error),
      });
    }
  }

  /**
   * A reminder's phone nudge, only when the member is away (ADR-0184,
   * decision 9). "Away" is the same 60-second window the header and the dot
   * read (ADR-0212), so a member reading the thread gets the line once and not
   * a banner for the same sentence. A failed read or a failed send is logged
   * and swallowed: the thread already has the reminder, and a push that fails
   * must never turn a delivered run into a failed one.
   */
  private async ring(task: ClaimedAgentTask, conversationId: string, body: string): Promise<void> {
    const now = (this.deps.now?.() ?? new Date()).getTime();

    // A presence read that fails is "away": the nudge is the thing being
    // delivered, and a missing timestamp must not silently drop it.
    let here = false;
    try {
      here = isOnline(await this.deps.tasks.lastSeenAt(task.userId), now);
    } catch (error) {
      logger.warn('Scheduled reminder presence could not be read', {
        task: task.id,
        error: String(error),
      });
    }
    if (here) return;

    try {
      await this.deps.notify(task.userId, {
        title: AGENT_REMINDER_PUSH_TITLE,
        body,
        url: `/chats/${conversationId}`,
      });
    } catch (error) {
      logger.warn('Scheduled reminder push could not be sent', {
        task: task.id,
        error: String(error),
      });
    }
  }

  private async telegram(userId: string, body: string): Promise<void> {
    if (!this.deps.notifyTelegram) return;
    try {
      await this.deps.notifyTelegram(userId, body);
    } catch (error) {
      logger.warn('Scheduled Telegram delivery could not be queued', {
        user: userId,
        error: String(error),
      });
    }
  }

  /** Moves the row to its next occurrence, or to `done` when it has none. */
  private async complete(task: ClaimedAgentTask, lastResult: string): Promise<void> {
    const next = nextRunAt(task.schedule, task.timezone, this.deps.now?.() ?? new Date());
    await this.deps.tasks.completeTask(task.id, task.leaseToken, {
      nextRunAt: next,
      lastResult,
    });
  }
}
