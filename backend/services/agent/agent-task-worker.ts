import { logger } from '@/backend/shared/logger';
import {
  AGENT_TASK_REAP_INTERVAL_MS,
  AGENT_TASK_TICK_BUDGET,
  AGENT_TASK_WORKER_POLL_MS,
  AGENT_TASK_WORKER_POOL,
  AGENT_TASK_WORKER_RUN_MS,
} from '@/backend/shared/domain/agent-task';
import type {
  AgentTaskRunnerService,
  AgentTaskRunOptions,
  AgentTaskSweepResult,
} from '@/backend/services/agent/agent-task-runner-service';
import type { AgentTaskKind } from '@/shared/contracts/agent-tasks';

export interface AgentTaskWorkerDeps {
  runner: Pick<AgentTaskRunnerService, 'run' | 'backlog' | 'reap'>;
  /** How long an idle lane waits before checking the queue again. */
  pollMs?: number;
  /** How often the idle worker reaps expired leases. */
  reapMs?: number;
  /** How many model-bearing runs this process may execute at once. */
  pool?: number;
  sleep?(ms: number): Promise<void>;
}

/**
 * The scheduled-task drain on the long-lived turn worker (#2676).
 *
 * Reminders and model-bearing runs have separate lanes so a slow provider call
 * can never hold a due reminder behind it. Both lanes claim through the same
 * database lease as the HTTP fallback; the worker simply keeps ticking after a
 * request would have ended. Each tick is bounded: it claims batches until its
 * due set is empty or its budget is spent, and logs the backlog it leaves. An
 * idle lane asks only the lightweight backlog RPC, not the whole drain.
 */
export class AgentTaskWorkerService {
  private stopping = false;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly deps: AgentTaskWorkerDeps) {}

  /** Asks every lane to finish its current tick and exit. */
  stop(): void {
    this.stopping = true;
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }

  async run(): Promise<void> {
    const pool = Math.max(1, this.deps.pool ?? AGENT_TASK_WORKER_POOL);
    await Promise.all([this.runReminders(), this.runModels(pool), this.runReaper()]);
  }

  private sleep(ms: number): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.deps.sleep) return this.deps.sleep(ms);
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.waiters.add(wake);
    });
  }

  private async probe(kinds: AgentTaskKind[]): Promise<number | null> {
    try {
      return (await this.deps.runner.backlog(kinds)).dueCount;
    } catch (error) {
      logger.warn('Scheduled task backlog probe failed', { kinds, error: String(error) });
      return null;
    }
  }

  private async tick(
    kinds: AgentTaskKind[],
    options: Omit<AgentTaskRunOptions, 'kinds'>
  ): Promise<AgentTaskSweepResult | null> {
    try {
      const result = await this.deps.runner.run({ kinds, ...options });
      if (result.claimed > 0 || result.dueAfter > 0) {
        logger.info('Scheduled task drain', {
          kinds,
          claimed: result.claimed,
          ran: result.ran,
          failed: result.failed,
          skipped: result.skipped,
          dueAtStart: result.dueAtStart,
          dueAfter: result.dueAfter,
          oldestDueAt: result.oldestDueAt,
          oldestDueAgeSeconds: result.oldestDueAgeSeconds,
          stopped: result.stopped,
        });
      }
      return result;
    } catch (error) {
      logger.warn('Scheduled task drain failed', { kinds, error: String(error) });
      return null;
    }
  }

  private async runReminders(): Promise<void> {
    const pollMs = this.deps.pollMs ?? AGENT_TASK_WORKER_POLL_MS;
    while (!this.stopping) {
      const due = await this.probe(['reminder']);
      if (due !== null && due > 0) {
        const result = await this.tick(['reminder'], {
          deadlineMs: null,
          maxRows: AGENT_TASK_TICK_BUDGET,
        });
        if (this.stopping) break;
        if (
          result &&
          result.claimed > 0 &&
          result.dueAfter > 0 &&
          !result.paused &&
          result.stopped !== 'deployment-budget'
        ) {
          // More reminders arrived or the tick budget ran out: yield briefly
          // and continue rather than waiting a full poll interval.
          await this.sleep(250);
          continue;
        }
      }
      await this.sleep(pollMs);
    }
  }

  private async runReaper(): Promise<void> {
    const interval = this.deps.reapMs ?? AGENT_TASK_REAP_INTERVAL_MS;
    while (!this.stopping) {
      try {
        await this.deps.runner.reap();
      } catch (error) {
        logger.warn('Scheduled task reaper failed', { error: String(error) });
      }
      if (this.stopping) break;
      await this.sleep(interval);
    }
  }

  private async runModels(pool: number): Promise<void> {
    const pollMs = this.deps.pollMs ?? AGENT_TASK_WORKER_POLL_MS;
    const active = new Set<Promise<AgentTaskSweepResult | null>>();

    while (!this.stopping) {
      while (!this.stopping && active.size < pool) {
        const due = await this.probe(['digest', 'task']);
        if (due === null || due === 0) break;
        const task = this.tick(['digest', 'task'], {
          deadlineMs: AGENT_TASK_WORKER_RUN_MS,
          maxRows: 1,
        });
        active.add(task);
        void task.finally(() => active.delete(task));
      }

      if (active.size === 0) {
        if (this.stopping) break;
        await this.sleep(pollMs);
        continue;
      }
      const finished = await Promise.race(active);
      // A failed attempt released its row for retry; do not hammer the
      // provider in a tight loop before the next try.
      if (finished && finished.failed > 0 && !this.stopping) await this.sleep(pollMs);
    }

    await Promise.all(active);
  }
}
