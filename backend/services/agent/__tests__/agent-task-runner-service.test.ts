import { describe, expect, it, vi } from 'vitest';

import type { AgentTaskRepository } from '@/backend/repositories/agent/agent-task-repository';
import {
  AgentTaskRunnerService,
  type AgentTaskRunnerDeps,
} from '@/backend/services/agent/agent-task-runner-service';
import type { AgentTurnSession } from '@/backend/services/chat/agent-turn-session';
import type { ChatAgentEvent } from '@/shared/contracts/chat';
import {
  AGENT_REMINDER_PUSH_TITLE,
  AGENT_TASK_BUDGET_SPENT,
  AGENT_TASK_FAILED,
  AGENT_TASK_MEMBER_DAY_BUDGET,
  AGENT_TASK_NO_SESSION,
  AGENT_TASK_SWEEP_LIMIT,
  type ClaimedAgentTask,
} from '@/backend/shared/domain/agent-task';

/**
 * The sweep (ADR-0184 decisions 2, 6 and 7, #1444).
 *
 * The claim itself is a database function pinned by the migration test; this is
 * the service's half: the operator's stop claims nothing, a reminder needs no
 * model, a spent member day leaves a line, and a failed attempt is released
 * twice before the third ends the task.
 */

const NOW = new Date('2026-11-29T06:00:00.000Z');

function claimed(patch: Partial<ClaimedAgentTask> = {}): ClaimedAgentTask {
  return {
    id: 'task-1',
    userId: 'user-1',
    kind: 'task',
    prompt: 'اكتب ملخصاً.',
    schedule: '0 6 * * *',
    timezone: 'Asia/Damascus',
    nextRunAt: '2026-11-29T03:00:00.000Z',
    tierCeiling: 1,
    budget: { tokens: 6_000, toolCalls: 3, remoteCalls: 1 },
    status: 'running',
    lastRunAt: null,
    lastResult: null,
    leaseToken: 'lease-1',
    leaseExpiresAt: '2026-11-29T06:05:00.000Z',
    attempts: 1,
    ...patch,
  };
}

function makeRunner(overrides: Partial<AgentTaskRunnerDeps> = {}) {
  const tasks = {
    create: vi.fn(async () => ({ id: 'task-new' })),
    timeZone: vi.fn(async () => 'Asia/Damascus'),
    lastSeenAt: vi.fn(async () => null as string | null),
    reap: vi.fn(async () => 0),
    claimDue: vi.fn(
      async (_limit: number, _leaseSeconds: number, _kinds?: string[]) => [] as ClaimedAgentTask[]
    ),
    backlog: vi.fn(async () => ({ dueCount: 0, oldestDueAt: null as string | null })),
    memberPaused: vi.fn(async () => false),
    usageForDay: vi.fn(async (_userId: string | null) => ({
      tokens: 0,
      toolCalls: 0,
      remoteCalls: 0,
    })),
    startRun: vi.fn(async () => 'run-1'),
    finishRun: vi.fn(async () => undefined),
    failRun: vi.fn(async () => undefined),
    completeTask: vi.fn(async () => true),
    releaseTask: vi.fn(async () => true),
    failTask: vi.fn(async () => true),
  } satisfies AgentTaskRepository;

  const session: AgentTurnSession = {
    supabase: {} as never,
    release: vi.fn(async () => undefined),
  };

  const say = vi.fn(async (_conversationId: string, _body: string) => ({ id: 'message-1' }));
  const notify = vi.fn(async (_userId: string, _payload: unknown) => undefined);
  const scheduledRun = vi.fn(async function* (
    _userId: string,
    _conversationId: string,
    _run: unknown,
    _context: unknown
  ): AsyncGenerator<ChatAgentEvent> {
    yield {
      type: 'done',
      message: { id: 'message-1', body: 'تم التشغيل.' },
    } as never;
  });

  const runner = new AgentTaskRunnerService({
    tasks,
    paused: false,
    openSession: vi.fn(async () => session),
    chats: () => ({ startAssistantThread: vi.fn(async () => ({ conversationId: 'c1' })) }),
    agent: () => ({ say, scheduledRun }),
    notify,
    now: () => NOW,
    ...overrides,
  });

  return { runner, tasks, session, say, scheduledRun, notify };
}

describe('the operator stop (ADR-0184 decision 7)', () => {
  it('answers without claiming, reaping or spending', async () => {
    const { runner, tasks } = makeRunner({ paused: true });

    await expect(runner.run()).resolves.toMatchObject({ paused: true, claimed: 0 });
    expect(tasks.reap).not.toHaveBeenCalled();
    expect(tasks.claimDue).not.toHaveBeenCalled();
  });

  it('obeys the console switch set at runtime (#1450)', async () => {
    const operatorPaused = vi.fn(async () => true);
    const { runner, tasks } = makeRunner({ operatorPaused });

    await expect(runner.run()).resolves.toMatchObject({ paused: true, claimed: 0 });
    expect(operatorPaused).toHaveBeenCalledOnce();
    expect(tasks.reap).not.toHaveBeenCalled();
    expect(tasks.claimDue).not.toHaveBeenCalled();
  });

  it('stops sweeping when the console switch cannot be read', async () => {
    const operatorPaused = vi.fn(async () => {
      throw new Error('offline');
    });
    const { runner, tasks } = makeRunner({ operatorPaused });

    await expect(runner.run()).resolves.toMatchObject({ paused: true, claimed: 0 });
    expect(tasks.claimDue).not.toHaveBeenCalled();
  });
});

describe('the budgets (ADR-0184 decision 6)', () => {
  it('does not claim when the deployment day is spent', async () => {
    const { runner, tasks } = makeRunner();
    tasks.usageForDay.mockResolvedValue({ tokens: 400_000, toolCalls: 0, remoteCalls: 0 });

    await expect(runner.run()).resolves.toMatchObject({
      claimed: 0,
      stopped: 'deployment-budget',
    });
    // The deployment read is the null-member sum, before any claim.
    expect(tasks.usageForDay).toHaveBeenCalledWith(null);
    expect(tasks.claimDue).not.toHaveBeenCalled();
  });

  it('leaves a line and moves on when the member day is spent', async () => {
    const { runner, tasks, say, scheduledRun } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed()]).mockResolvedValueOnce([]);
    tasks.usageForDay.mockImplementation(async (userId: string | null) =>
      userId === null ? { tokens: 0, toolCalls: 0, remoteCalls: 0 } : AGENT_TASK_MEMBER_DAY_BUDGET
    );

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, ran: 1 });
    expect(scheduledRun).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith('c1', AGENT_TASK_BUDGET_SPENT);
    expect(tasks.finishRun).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({ tokens: 0, messageId: 'message-1' })
    );
    expect(tasks.completeTask).toHaveBeenCalledWith(
      'task-1',
      'lease-1',
      expect.objectContaining({ nextRunAt: expect.any(Date) })
    );
  });
});

describe('the server clamps a forged task budget (#2633)', () => {
  it('caps the meter to the remaining member day and deployment day before the run', async () => {
    const { runner, tasks, scheduledRun } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([
      claimed({
        budget: { tokens: 10_000_000, toolCalls: 1_000, remoteCalls: 1_000 },
      }),
    ]);
    tasks.usageForDay.mockImplementation(async (userId: string | null) =>
      userId === null
        ? { tokens: 395_000, toolCalls: 198, remoteCalls: 59 }
        : { tokens: 50_000, toolCalls: 29, remoteCalls: 9 }
    );

    await runner.run();

    expect(scheduledRun).toHaveBeenCalledTimes(1);
    const run = scheduledRun.mock.calls[0]?.[2] as {
      meter: { limit: Record<string, number> };
    };
    // min(task, 60000-50000, 400000-395000) and the tool/remote counts.
    expect(run.meter.limit).toEqual({ tokens: 5_000, toolCalls: 1, remoteCalls: 1 });
  });

  it('keeps the task budget when the remaining days are larger', async () => {
    const { runner, tasks, scheduledRun } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([
      claimed({
        budget: { tokens: 6_000, toolCalls: 3, remoteCalls: 1 },
      }),
    ]);

    await runner.run();

    const run = scheduledRun.mock.calls[0]?.[2] as {
      meter: { limit: Record<string, number> };
    };
    expect(run.meter.limit).toEqual({ tokens: 6_000, toolCalls: 3, remoteCalls: 1 });
  });
});

describe('a reminder needs no model (ADR-0184 decision 8)', () => {
  it('delivers the member sentence verbatim', async () => {
    const { runner, tasks, say, scheduledRun } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اشرب الماء.' })]);

    await runner.run();

    expect(scheduledRun).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith('c1', 'اشرب الماء.');
    expect(tasks.completeTask).toHaveBeenCalledWith(
      'task-1',
      'lease-1',
      expect.objectContaining({ lastResult: 'اشرب الماء.' })
    );
  });
});

describe('a reminder reaches the thread once, and the phone when away (ADR-0184 decision 9)', () => {
  it('does not ring a member who is reading the app', async () => {
    const { runner, tasks, say, notify } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اشرب الماء.' })]);
    // The 60-second window the header and the dot read (ADR-0212).
    tasks.lastSeenAt.mockResolvedValue(new Date(NOW.getTime() - 10_000).toISOString());

    const result = await runner.run();

    expect(result.ran).toBe(1);
    expect(say).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it('rings a member who is away, with the sentence and the thread it landed in', async () => {
    const { runner, tasks, notify } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اتصل بأمك.' })]);
    tasks.lastSeenAt.mockResolvedValue(new Date(NOW.getTime() - 10 * 60_000).toISOString());

    await runner.run();

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('user-1', {
      title: AGENT_REMINDER_PUSH_TITLE,
      body: 'اتصل بأمك.',
      url: '/chats/c1',
    });
  });

  it('does not let a failed push fail the run', async () => {
    const failingNotify = vi.fn(async () => {
      throw new Error('FCM said no');
    });
    const { runner, tasks } = makeRunner({ notify: failingNotify });
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اشرب الماء.' })]);

    const result = await runner.run();

    expect(failingNotify).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ran: 1, failed: 0 });
    expect(tasks.finishRun).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({ result: 'اشرب الماء.' })
    );
    expect(tasks.completeTask).toHaveBeenCalledTimes(1);
  });

  it('leaves a task (which has a digest) to the thread', async () => {
    const { runner, tasks, notify } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed()]);

    await runner.run();

    expect(notify).not.toHaveBeenCalled();
  });

  it('pushes when the presence read fails, rather than silently dropping the nudge', async () => {
    const { runner, tasks, notify } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اشرب الماء.' })]);
    tasks.lastSeenAt.mockRejectedValue(new Error('presence db down'));

    const result = await runner.run();

    expect(result.ran).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('still delivers when the member day is spent, because it spends nothing', async () => {
    const { runner, tasks, say } = makeRunner();
    tasks.claimDue.mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'اشرب الماء.' })]);
    tasks.usageForDay.mockImplementation(async (userId: string | null) =>
      userId === null ? { tokens: 0, toolCalls: 0, remoteCalls: 0 } : AGENT_TASK_MEMBER_DAY_BUDGET
    );

    const result = await runner.run();

    expect(result.ran).toBe(1);
    expect(say).toHaveBeenCalledWith('c1', 'اشرب الماء.');
    expect(say).not.toHaveBeenCalledWith('c1', AGENT_TASK_BUDGET_SPENT);
    expect(tasks.usageForDay).not.toHaveBeenCalledWith('user-1');
  });
});

describe('a dead lease (ADR-0184 decision 2)', () => {
  async function* failingRun(): AsyncGenerator<ChatAgentEvent> {
    yield* [] as ChatAgentEvent[];
    throw new Error('provider died');
  }

  it('releases the first two failures for another sweep', async () => {
    const { runner, tasks, scheduledRun } = makeRunner();
    scheduledRun.mockImplementation(failingRun);
    tasks.claimDue.mockResolvedValueOnce([claimed({ attempts: 1 })]);

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, skipped: 0, failed: 1 });
    expect(tasks.failRun).toHaveBeenCalled();
    expect(tasks.releaseTask).toHaveBeenCalledWith('task-1', 'lease-1', 'provider died');
    expect(tasks.failTask).not.toHaveBeenCalled();
  });

  it('ends the task on the third attempt and says so', async () => {
    const { runner, tasks, say, scheduledRun } = makeRunner();
    scheduledRun.mockImplementation(failingRun);
    tasks.claimDue.mockResolvedValueOnce([claimed({ attempts: 3 })]);

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, failed: 1 });
    expect(tasks.failTask).toHaveBeenCalledWith('task-1', 'lease-1', AGENT_TASK_FAILED);
    expect(say).toHaveBeenCalledWith('c1', AGENT_TASK_FAILED);
  });
});

describe('the member stop (ADR-0184 decision 7)', () => {
  it('releases a claimed row when the member paused between claim and run', async () => {
    const { runner, tasks, say } = makeRunner();
    tasks.memberPaused.mockResolvedValue(true);
    tasks.claimDue.mockResolvedValueOnce([claimed()]);

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, skipped: 1, ran: 0 });
    expect(tasks.startRun).not.toHaveBeenCalled();
    expect(tasks.releaseTask).toHaveBeenCalledWith('task-1', 'lease-1', 'أوقف العضو مهامه.', 0);
    expect(say).not.toHaveBeenCalled();
  });
});

describe('a session that cannot be opened', () => {
  it('retries, and fails the task on its last attempt', async () => {
    const { runner, tasks } = makeRunner({
      openSession: vi.fn(async () => null),
    });
    tasks.claimDue.mockResolvedValueOnce([claimed({ attempts: 3 })]);

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, failed: 1 });
    expect(tasks.failTask).toHaveBeenCalledWith('task-1', 'lease-1', AGENT_TASK_NO_SESSION);
    expect(tasks.releaseTask).not.toHaveBeenCalled();
  });
});

describe('the sweep', () => {
  it('reaps before claiming', async () => {
    const { runner, tasks } = makeRunner();
    tasks.reap.mockResolvedValue(2);

    const result = await runner.run();

    expect(result.reaped).toBe(2);
    expect(tasks.reap).toHaveBeenCalledTimes(1);
  });

  it('does not start a second model run once the deadline is close', async () => {
    let clock = NOW.getTime();
    const { runner, tasks, scheduledRun } = makeRunner({
      now: () => new Date(clock),
    });
    tasks.claimDue
      .mockResolvedValueOnce([claimed({ kind: 'reminder', prompt: 'تذكير.' })])
      .mockResolvedValueOnce([claimed({ id: 'task-2', kind: 'task' })]);
    // The reminder finishes, and the clock jumps past the sweep's deadline.
    tasks.completeTask.mockImplementation(async () => {
      clock += 60_000;
      return true;
    });

    const result = await runner.run();

    expect(result).toMatchObject({ claimed: 1, ran: 1, stopped: 'deadline' });
    expect(tasks.claimDue).toHaveBeenCalledTimes(1);
    expect(scheduledRun).not.toHaveBeenCalled();
  });

  it('claims past the old five-row limit in one tick and reports the empty remainder (#2676)', async () => {
    const { runner, tasks } = makeRunner();
    const due = Array.from({ length: AGENT_TASK_SWEEP_LIMIT + 1 }, (_, index) =>
      claimed({ id: `task-${index + 1}`, kind: 'reminder', prompt: `تذكير ${index + 1}.` })
    );
    const queue = [...due];
    tasks.claimDue.mockImplementation(async (limit: number) => queue.splice(0, limit));
    tasks.backlog.mockImplementation(async () => ({
      dueCount: queue.length,
      oldestDueAt: queue[0]?.nextRunAt ?? null,
    }));

    const result = await runner.run({ kinds: ['reminder'], deadlineMs: null });

    expect(result).toMatchObject({
      claimed: AGENT_TASK_SWEEP_LIMIT + 1,
      ran: AGENT_TASK_SWEEP_LIMIT + 1,
      dueAtStart: AGENT_TASK_SWEEP_LIMIT + 1,
      dueAfter: 0,
      oldestDueAt: null,
      oldestDueAgeSeconds: null,
    });
    expect(tasks.claimDue).toHaveBeenCalledTimes(2);
    expect(tasks.claimDue).toHaveBeenCalledWith(AGENT_TASK_SWEEP_LIMIT, expect.any(Number), [
      'reminder',
    ]);
  });

  it('drains fifty due reminders in one tick instead of waiting for another day', async () => {
    const { runner, tasks } = makeRunner();
    const due = Array.from({ length: 50 }, (_, index) =>
      claimed({ id: `task-${index + 1}`, kind: 'reminder', prompt: `تذكير ${index + 1}.` })
    );
    const queue = [...due];
    tasks.claimDue.mockImplementation(async (limit: number) => queue.splice(0, limit));
    tasks.backlog.mockImplementation(async () => ({
      dueCount: queue.length,
      oldestDueAt: queue[0]?.nextRunAt ?? null,
    }));

    const result = await runner.run({ kinds: ['reminder'], deadlineMs: null });

    expect(result).toMatchObject({ claimed: 50, ran: 50, dueAtStart: 50, dueAfter: 0 });
    expect(tasks.claimDue).toHaveBeenCalledTimes(11);
  });

  it('reports the remaining due count and oldest due age when the tick budget is spent', async () => {
    const { runner, tasks } = makeRunner();
    const due = Array.from({ length: 8 }, (_, index) =>
      claimed({
        id: `task-${index + 1}`,
        kind: 'reminder',
        prompt: `تذكير ${index + 1}.`,
        nextRunAt: new Date(NOW.getTime() - (8 - index) * 60_000).toISOString(),
      })
    );
    const queue = [...due];
    tasks.claimDue.mockImplementation(async (limit: number) => queue.splice(0, limit));
    tasks.backlog.mockImplementation(async () => ({
      dueCount: queue.length,
      oldestDueAt: queue[0]?.nextRunAt ?? null,
    }));

    const result = await runner.run({ kinds: ['reminder'], deadlineMs: null, maxRows: 6 });

    expect(result).toMatchObject({
      claimed: 6,
      ran: 6,
      dueAtStart: 8,
      dueAfter: 2,
      stopped: 'tick-budget',
      oldestDueAgeSeconds: 120,
    });
    expect(result.oldestDueAt).toBe(due[6]?.nextRunAt);
  });
});
