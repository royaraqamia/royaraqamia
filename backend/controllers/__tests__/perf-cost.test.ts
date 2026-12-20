import { describe, expect, it, vi } from 'vitest';

const { authorized, report } = vi.hoisted(() => ({
  authorized: vi.fn(() => true),
  report: vi.fn(),
}));

vi.mock('@/backend/shared/cron-auth', () => ({ isCronAuthorized: authorized }));
vi.mock('@/backend/config/observability', () => ({
  createQueryCostService: () => ({ report }),
}));

import { authenticatePerfCost, getQueryCostReport } from '@/backend/controllers/perf-cost';

function jsonBody(result: Awaited<ReturnType<typeof getQueryCostReport>>) {
  if ('redirect' in result) throw new Error('unexpected redirect');
  return result.body as Record<string, unknown>;
}

function params(overrides: Record<string, string> = {}) {
  return new URLSearchParams({ dayA: '2026-11-22', dayB: '2026-11-29', ...overrides });
}

describe('the cost dashboard route', () => {
  it('accepts only the cron credential at the token door', () => {
    authorized.mockReturnValueOnce(false);
    expect(authenticatePerfCost(new Headers())).toBeNull();

    authorized.mockReturnValueOnce(true);
    expect(authenticatePerfCost(new Headers())).toEqual({ userId: 'cron', userEmail: '' });
  });

  it('refuses an impossible day before reading either table', async () => {
    const result = await getQueryCostReport(params({ dayB: '2026-02-30' }));

    expect(result.status).toBe(400);
    expect(report).not.toHaveBeenCalled();
  });

  it('serves the delta and the origin samples on one response', async () => {
    report.mockResolvedValueOnce({
      dayA: '2026-11-22',
      dayB: '2026-11-29',
      query: 'notifications',
      deltas: [],
      withheld: 0,
      origin: [],
    });

    const result = await getQueryCostReport(params({ query: 'notifications' }));

    expect(result.status).toBe(200);
    expect(report).toHaveBeenCalledWith({
      query: 'notifications',
      dayA: '2026-11-22',
      dayB: '2026-11-29',
    });
    expect(jsonBody(result)).toMatchObject({ success: true, withheld: 0 });
  });
});
