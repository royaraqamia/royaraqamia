import { describe, expect, it, vi } from 'vitest';

const { authorized, run } = vi.hoisted(() => ({
  authorized: vi.fn(() => true),
  run: vi.fn(),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@/backend/shared/cron-auth', () => ({ isCronAuthorized: authorized }));
vi.mock('@/backend/config/agent-tasks', () => ({
  createAgentTaskRunnerService: () => ({ run }),
}));

import { authenticateAgentTasks, runAgentTasks } from '@/backend/controllers/agent-tasks';

function jsonBody(result: Awaited<ReturnType<typeof runAgentTasks>>) {
  if ('redirect' in result) throw new Error('unexpected redirect');
  return result.body as Record<string, unknown>;
}

describe('the scheduled task fallback route (#2676)', () => {
  it('refuses a caller without the cron secret', () => {
    authorized.mockReturnValueOnce(false);

    expect(authenticateAgentTasks(new Headers())).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('returns the due backlog from the tick so the workflow can go red', async () => {
    run.mockResolvedValueOnce({
      paused: false,
      reaped: 0,
      claimed: 6,
      ran: 6,
      failed: 0,
      skipped: 0,
      dueAtStart: 8,
      dueAfter: 2,
      oldestDueAt: '2026-12-20T12:00:00.000Z',
      oldestDueAgeSeconds: 120,
      stopped: 'deadline',
    });

    const result = await runAgentTasks();

    expect(result.status).toBe(200);
    expect(jsonBody(result)).toMatchObject({
      success: true,
      claimed: 6,
      dueAtStart: 8,
      dueAfter: 2,
      oldestDueAt: '2026-12-20T12:00:00.000Z',
      oldestDueAgeSeconds: 120,
    });
  });
});
