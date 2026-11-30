import { describe, expect, it, vi } from 'vitest';

import { AgentActionAuditService } from '@/backend/services/agent/agent-action-audit-service';
import type {
  AgentActionAuditRepository,
  AgentActionAuditSource,
} from '@/backend/repositories/agent/agent-action-audit-repository';
import { PRODUCTS } from '@/backend/services/tools/registry';
import { AGENT_AUDIT_PRODUCTS } from '@/shared/contracts/agent-action-audit';

const source = (overrides: Partial<AgentActionAuditSource> = {}): AgentActionAuditSource => ({
  id: 'action-1',
  createdAt: '2026-11-30T09:00:00.000Z',
  tool: 'record_expense',
  args: { amount: 12, api_key: 'never-render-me' },
  status: 'applied',
  result: { confirmation: 'تم تسجيل المصروف' },
  grantId: null,
  tier: 1,
  ...overrides,
});

function serviceFor(rows: AgentActionAuditSource[], names = new Map<string, string>()) {
  const repository = {
    list: vi.fn(async () => ({ rows, nextCursor: null })),
  } as unknown as AgentActionAuditRepository;
  const appNames = { names: vi.fn(async () => names) };
  const service = new AgentActionAuditService({
    actions: repository,
    appNames,
    productTools: () => ({ record_expense: 'spendtrack', undo_effect: 'assistant' }),
  });
  return { service, repository, appNames };
}

describe('the audit service', () => {
  it('says why each action ran, with a grant distinct from a tap', async () => {
    const { service } = serviceFor([
      source({ id: 'granted', grantId: 'grant-1' }),
      source({ id: 'tapped' }),
      source({ id: 'proposed', status: 'proposed', result: null, grantId: null }),
      source({ id: 'refused', status: 'rejected', result: null, grantId: null }),
    ]);

    const { rows } = await service.list('member-1');

    expect(rows.map((row) => row.cause)).toEqual(['grant', 'tap', 'proposed', 'refused']);
    expect(rows[0]?.answer).toBe('تم تسجيل المصروف');
    expect(rows[2]?.answer).toBe('');
  });

  it('names a remote app as the member named it, or says it is gone', async () => {
    const { service } = serviceFor(
      [
        source({ id: 'named', tool: 'app:conn-1:send_message', args: { body: 'مرحبا' } }),
        source({ id: 'gone', tool: 'app:conn-2:send_message', args: { body: 'مرحبا' } }),
      ],
      new Map([['conn-1', 'مساحتي']])
    );

    const { rows } = await service.list('member-1');

    expect(rows[0]?.product).toBe('mcp-store');
    expect(rows[0]?.appName).toBe('مساحتي');
    expect(rows[0]?.sentence).toContain('مساحتي');
    expect(rows[0]?.appGone).toBe(false);
    expect(rows[1]?.appName).toBeNull();
    expect(rows[1]?.appGone).toBe(true);
    expect(rows[1]?.sentence).toContain('send message');
  });

  it('keeps the argument out of the answer, whatever the tool put in it', async () => {
    const { service } = serviceFor([
      source({
        result: { result: { token: 'never-render-me' } },
        args: { api_key: 'never-render-me' },
      }),
    ]);

    const { rows } = await service.list('member-1');

    expect(rows[0]?.answer).toBe('تم التنفيذ.');
    expect(JSON.stringify(rows)).not.toContain('never-render-me');
  });

  it('derives the product from the registry and falls back for remote and unknown tools', async () => {
    const { service } = serviceFor([
      source({ id: 'known', tool: 'record_expense' }),
      source({ id: 'remote', tool: 'app:conn-1:search' }),
      source({ id: 'unknown', tool: 'a_tool_from_the_future' }),
    ]);

    const { rows } = await service.list('member-1');

    expect(rows.map((row) => row.product)).toEqual(['spendtrack', 'mcp-store', 'assistant']);
  });

  it('still draws rows when app names cannot be read', async () => {
    const repository = {
      list: vi.fn(async () => ({
        rows: [source({ tool: 'app:conn-1:search' })],
        nextCursor: null,
      })),
    } as unknown as AgentActionAuditRepository;
    const service = new AgentActionAuditService({
      actions: repository,
      appNames: {
        names: vi.fn(async () => {
          throw new Error('apps unavailable');
        }),
      },
      productTools: () => ({}),
    });

    const { rows } = await service.list('member-1');
    expect(rows[0]?.appGone).toBe(true);
    expect(rows[0]?.sentence).toContain('search');
  });

  it('carries every registry owner in the shared filter list', () => {
    for (const product of PRODUCTS) {
      expect(AGENT_AUDIT_PRODUCTS).toContain(product);
    }
  });

  it('hands the page size and the filters to the repository unchanged', async () => {
    const { service, repository } = serviceFor([]);
    await service.list('member-1', { product: 'spendtrack', outcome: 'applied', limit: 10 });
    expect(repository.list).toHaveBeenCalledWith(
      'member-1',
      expect.objectContaining({ product: 'spendtrack', outcome: 'applied', limit: 10 })
    );
  });
});
