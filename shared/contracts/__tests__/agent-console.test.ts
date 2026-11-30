import { describe, expect, it } from 'vitest';

import {
  AgentConsoleRevokeSchema,
  AgentConsoleSnapshotSchema,
} from '@/shared/contracts/agent-console';

/**
 * The shape is the boundary (#1450): even if a repository is later widened, a
 * field that is not named here cannot travel to the browser.
 */
describe('AgentConsoleSnapshotSchema', () => {
  const payload = {
    generatedAt: '2026-11-30T08:00:00.000Z',
    paused: false,
    counts: {
      turns: 1,
      failedTurns: 1,
      turnsInFlight: 0,
      actions: 1,
      liveGrants: 0,
      revokedGrants: 0,
      tasks: 0,
      runningTasks: 0,
      memories: 2,
      tokensToday: 0,
      toolCallsToday: 0,
      remoteCallsToday: 0,
    },
    failedTurns: [
      {
        id: 'turn-1',
        createdAt: '2026-11-30T08:00:00.000Z',
        memberId: 'member-1',
        origin: 'run',
        state: 'failed',
        attempts: 2,
        failure: 'تعذّر الحصول على ردّ من نور. حاول مرّة أخرى.',
        question: 'سؤال العضو الذي لا يظهر',
      },
    ],
    inFlightTurns: [],
    runs: [],
    actions: [
      {
        id: 'action-1',
        createdAt: '2026-11-30T08:00:00.000Z',
        tool: 'record_expense',
        outcome: 'applied',
        cause: 'grant',
        product: 'spendtrack',
        tier: 1,
        args: { password: 'سر' },
      },
    ],
    grants: [],
    tasks: [],
    members: [],
  };

  it('drops a member question and a tool argument instead of carrying them', () => {
    const parsed = AgentConsoleSnapshotSchema.parse(payload);

    expect(parsed.failedTurns[0]?.failure).toBe(payload.failedTurns[0]?.failure);
    expect(JSON.stringify(parsed)).not.toContain('سؤال العضو الذي لا يظهر');
    expect(JSON.stringify(parsed)).not.toContain('password');
  });

  it('refuses a revoke target that is not an id the database could hold', () => {
    expect(AgentConsoleRevokeSchema.safeParse({ id: 'not-an-id' }).success).toBe(false);
    expect(
      AgentConsoleRevokeSchema.safeParse({ id: '00000000-0000-4000-8000-000000000001' }).success
    ).toBe(true);
  });
});
