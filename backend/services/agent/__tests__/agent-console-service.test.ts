import { describe, expect, it, vi } from 'vitest';

import type {
  AgentConsoleRepository,
  AgentConsoleSource,
} from '@/backend/repositories/admin/agent-console-repository';
import { AgentConsoleService } from '@/backend/services/agent/agent-console-service';
import { FAILURE_SENTENCES } from '@/shared/contracts/chat-agent-failures.mjs';
import { AGENT_CONSOLE_UNKNOWN_FAILURE } from '@/shared/contracts/agent-console';

/**
 * The console's words (#1450). A failed turn carries its one known sentence and
 * its attempt count; an unknown error is replaced, never copied. A run is not a
 * member's turn, and neither one carries the member's question.
 */
const RAW_ERROR = 'سطر كتبه العضو داخل استثناء غير معروف';

function source(patch: Partial<AgentConsoleSource> = {}): AgentConsoleSource {
  return {
    paused: false,
    counts: {
      turns: 2,
      failedTurns: 2,
      turnsInFlight: 1,
      actions: 1,
      liveGrants: 1,
      revokedGrants: 0,
      tasks: 1,
      runningTasks: 1,
      memories: 4,
      tokensToday: 120,
      toolCallsToday: 3,
      remoteCallsToday: 1,
    },
    failedTurns: [
      {
        id: 'turn-run',
        createdAt: '2026-11-30T08:00:00.000Z',
        memberId: 'member-1',
        origin: 'run',
        state: 'failed',
        attempts: 2,
        error: FAILURE_SENTENCES.provider,
      },
      {
        id: 'turn-member',
        createdAt: '2026-11-30T08:01:00.000Z',
        memberId: 'member-2',
        origin: 'member',
        state: 'failed',
        attempts: 1,
        error: RAW_ERROR,
      },
    ],
    inFlightTurns: [
      {
        id: 'turn-open',
        createdAt: '2026-11-30T08:02:00.000Z',
        memberId: 'member-3',
        origin: 'member',
        state: 'running',
        attempts: 0,
        error: null,
      },
    ],
    runs: [
      {
        id: 'task-1',
        taskId: 'task-1',
        userId: 'member-1',
        kind: 'task',
        status: 'running',
        leaseExpiresAt: '2026-11-30T08:10:00.000Z',
        attempts: 1,
        startedAt: '2026-11-30T08:00:00.000Z',
        tokens: 20,
        toolCalls: 1,
        remoteCalls: 0,
      },
    ],
    actions: [
      {
        id: 'action-1',
        createdAt: '2026-11-30T08:03:00.000Z',
        tool: 'record_expense',
        outcome: 'applied',
        causeGrantId: 'grant-1',
        product: '',
        tier: 1,
      },
    ],
    grants: [
      {
        id: 'grant-1',
        user_id: 'member-1',
        tool_id: 'record_expense',
        granted_at: '2026-11-28T08:00:00.000Z',
        granted_from: 'settings',
        last_used_at: null,
        revoked_at: null,
      },
    ],
    tasks: [
      {
        id: 'task-1',
        user_id: 'member-1',
        kind: 'task',
        status: 'running',
        schedule: '0 6 * * *',
        timezone: 'Asia/Damascus',
        next_run_at: null,
        last_run_at: null,
        attempts: 1,
        tier_ceiling: 1,
      },
    ],
    members: [{ userId: 'member-1', turnsToday: 1, tokens: 20, toolCalls: 1, remoteCalls: 0 }],
    ...patch,
  };
}

function makeService(patch: Partial<AgentConsoleSource> = {}, revoked = true) {
  const consoleRepo = {
    paused: vi.fn(async () => source(patch).paused),
    snapshot: vi.fn(async () => source(patch)),
    setPaused: vi.fn(async () => undefined),
    revokeGrant: vi.fn(async () => revoked),
  } satisfies AgentConsoleRepository;
  const service = new AgentConsoleService({
    console: consoleRepo,
    productTools: () => ({ record_expense: 'spendtrack' }),
  });
  return { service, consoleRepo };
}

describe('AgentConsoleService', () => {
  it('shows a failed turn with its one sentence and its attempt count', async () => {
    const { service } = makeService();
    const snapshot = await service.snapshot();

    expect(snapshot.failedTurns[0]).toMatchObject({
      failure: FAILURE_SENTENCES.provider,
      attempts: 2,
      origin: 'run',
    });
    expect(snapshot.failedTurns[1]?.failure).toBe(AGENT_CONSOLE_UNKNOWN_FAILURE);
  });

  it('never copies an unknown error, a question or a task prompt', async () => {
    const { service } = makeService();
    const text = JSON.stringify(await service.snapshot());

    expect(text).not.toContain(RAW_ERROR);
    expect(text).not.toContain('question');
    expect(text).not.toContain('prompt');
    expect(text).not.toContain('partialText');
  });

  it('keeps a scheduled run separate from a member turn', async () => {
    const { service } = makeService();
    const snapshot = await service.snapshot();

    expect(snapshot.runs).toHaveLength(1);
    expect(snapshot.runs[0]?.taskId).toBe('task-1');
    expect(snapshot.failedTurns[0]?.origin).toBe('run');
    expect(snapshot.inFlightTurns[0]?.origin).toBe('member');
  });

  it('names the grant as the cause and the registry as the product', async () => {
    const { service } = makeService();
    const snapshot = await service.snapshot();

    expect(snapshot.actions[0]).toMatchObject({ cause: 'grant', product: 'spendtrack' });
  });

  it('writes only the deployment switch and the revoke', async () => {
    const { service, consoleRepo } = makeService();

    await service.setPaused(true);
    expect(consoleRepo.setPaused).toHaveBeenCalledWith(true);

    await expect(service.revokeGrant('grant-1')).resolves.toBeUndefined();
    expect(consoleRepo.revokeGrant).toHaveBeenCalledWith('grant-1');

    const missing = makeService({}, false);
    await expect(missing.service.revokeGrant('grant-2')).rejects.toMatchObject({ statusCode: 404 });
  });
});
