import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { createSupabaseAgentActionAuditRepository } from '@/backend/repositories/agent/agent-action-audit-repository';

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

function fakeClient(data: unknown[]) {
  const calls: RpcCall[] = [];
  const supabase = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve({ data, error: null });
    },
  } as unknown as SupabaseClient;
  return { supabase, calls };
}

const row = {
  id: 'action-1',
  conversation_id: 'thread-1',
  message_id: 'message-1',
  tool: 'record_expense',
  args: { amount: 12, secret: 'do-not-copy' },
  status: 'applied',
  result: { confirmation: 'تم تسجيل المصروف' },
  tier: 1,
  grant_id: 'grant-1',
  resolved_at: '2026-11-30T10:00:00.000Z',
  resolved_by: 'member-1',
  created_at: '2026-11-30T09:00:00.000Z',
};

describe('the audit repository', () => {
  it('asks the member-scoped function for limit + 1 and makes a cursor from the last drawn row', async () => {
    const { supabase, calls } = fakeClient([
      { ...row, id: 'newer' },
      { ...row, id: 'older' },
    ]);
    const repository = createSupabaseAgentActionAuditRepository(supabase);

    const page = await repository.list('member-1', {
      product: 'spendtrack',
      outcome: 'applied',
      limit: 1,
      productTools: { record_expense: 'spendtrack' },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.name).toBe('agent_action_audit_page');
    expect(calls[0]?.args).toMatchObject({
      p_user_id: 'member-1',
      p_product: 'spendtrack',
      p_outcome: 'applied',
      p_limit: 2,
      p_before: null,
      p_before_id: null,
    });
    expect(calls[0]?.args.p_tool_products).toEqual({ record_expense: 'spendtrack' });
    expect(page.rows.map((item) => item.id)).toEqual(['newer']);
    expect(page.nextCursor).not.toBeNull();
  });

  it('treats `all` as no filter and clamps a hand-edited page size', async () => {
    const { supabase, calls } = fakeClient([]);
    const repository = createSupabaseAgentActionAuditRepository(supabase);

    await repository.list('member-1', {
      product: 'all',
      outcome: 'all',
      limit: 999,
    });

    expect(calls[0]?.args.p_product).toBeNull();
    expect(calls[0]?.args.p_outcome).toBeNull();
    expect(calls[0]?.args.p_tool_products).toBeNull();
    expect(calls[0]?.args.p_limit).toBe(101);
  });

  it('sends an opaque cursor back as the two keyset halves', async () => {
    const first = fakeClient([
      { ...row, id: 'newer' },
      { ...row, id: 'older' },
    ]);
    const repository = createSupabaseAgentActionAuditRepository(first.supabase);
    const page = await repository.list('member-1', { limit: 1 });
    const cursor = page.nextCursor;
    expect(cursor).toBeTruthy();

    const second = fakeClient([]);
    const paged = createSupabaseAgentActionAuditRepository(second.supabase);
    await paged.list('member-1', { before: cursor, limit: 1 });

    expect(second.calls[0]?.args.p_before).toBe(row.created_at);
    expect(second.calls[0]?.args.p_before_id).toBe('newer');
  });

  it('ignores a malformed cursor and maps the row without copying its arguments into a second shape', async () => {
    const { supabase } = fakeClient([row]);
    const repository = createSupabaseAgentActionAuditRepository(supabase);
    const page = await repository.list('member-1', { before: 'not-a-cursor' });

    expect(page.rows[0]).toMatchObject({
      id: row.id,
      tool: row.tool,
      grantId: row.grant_id,
      status: row.status,
    });
    expect(page.rows[0]?.args).toEqual(row.args);
    expect(page.nextCursor).toBeNull();
  });
});
