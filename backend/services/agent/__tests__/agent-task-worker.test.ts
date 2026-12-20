import { describe, expect, it, vi } from 'vitest';

import type {
  AgentTaskSweepResult,
  AgentTaskRunOptions,
} from '@/backend/services/agent/agent-task-runner-service';
import { AgentTaskWorkerService } from '@/backend/services/agent/agent-task-worker';

function result(patch: Partial<AgentTaskSweepResult> = {}): AgentTaskSweepResult {
  return {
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
    ...patch,
  };
}

describe('the scheduled-task worker lanes (#2676)', () => {
  it('runs reminders on their own lane while a model-bearing run is in flight', async () => {
    const calls: AgentTaskRunOptions[] = [];
    let releaseModel: () => void = () => undefined;
    const modelBlocked = new Promise<void>((resolve) => {
      releaseModel = resolve;
    });
    let remindersDone: (() => void) | null = null;
    const sawReminder = new Promise<void>((resolve) => {
      remindersDone = resolve;
    });

    const runner = {
      reap: vi.fn(async () => 0),
      backlog: vi.fn(async () => ({ dueCount: 1, oldestDueAt: null as string | null })),
      run: vi.fn(async (options: AgentTaskRunOptions = {}) => {
        calls.push(options);
        const kinds = options.kinds ?? [];
        if (kinds.includes('reminder')) {
          // The reminder lane runs immediately while the model lane stays in
          // flight; the test stops the worker once it has seen both.
          remindersDone?.();
          return result({ claimed: 1, ran: 1, dueAtStart: 1 });
        }
        // A model run is slow: it stays in flight until the reminder has run.
        await modelBlocked;
        return result({ claimed: 1, ran: 1, dueAtStart: 1 });
      }),
    };

    const worker = new AgentTaskWorkerService({
      runner,
      pool: 1,
      pollMs: 5,
      reapMs: 5,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    const running = worker.run();

    await sawReminder;
    // The model lane is still blocked, yet the reminder lane already finished.
    const reminderCall = calls.find((call) => call.kinds?.includes('reminder'));
    expect(reminderCall).toMatchObject({ deadlineMs: null });
    expect(calls.some((call) => call.kinds?.includes('task'))).toBe(true);

    worker.stop();
    releaseModel();
    await running;
  });

  it('passes a worker deadline to model runs, not the HTTP request deadline', async () => {
    const calls: AgentTaskRunOptions[] = [];
    let worker: AgentTaskWorkerService | null = null;
    const runner = {
      reap: vi.fn(async () => 0),
      backlog: vi.fn(async () => ({ dueCount: 1, oldestDueAt: null as string | null })),
      run: vi.fn(async (options: AgentTaskRunOptions = {}) => {
        calls.push(options);
        if (options.kinds?.includes('task')) {
          worker?.stop();
          return result({ claimed: 1, ran: 1 });
        }
        return result();
      }),
    };
    worker = new AgentTaskWorkerService({
      runner,
      pool: 1,
      pollMs: 1,
      reapMs: 1,
      sleep: async () => undefined,
    });

    await worker.run();

    const modelCall = calls.find((call) => call.kinds?.includes('task'));
    expect(modelCall?.maxRows).toBe(1);
    expect(modelCall?.deadlineMs).toBeGreaterThan(0);
  });
});
