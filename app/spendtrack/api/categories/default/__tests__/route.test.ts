import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

interface RawRow {
  [key: string]: unknown;
}

interface QueryCall {
  table: string;
  select?: string;
  eq: Array<[string, unknown]>;
  is: Array<[string, unknown]>;
}

const calls: QueryCall[] = [];
let rows: RawRow[] = [];

class FakeQuery {
  constructor(private readonly call: QueryCall) {}

  select(columns: string) {
    this.call.select = columns;
    return this;
  }

  eq(column: string, value: unknown) {
    this.call.eq.push([column, value]);
    return this;
  }

  is(column: string, value: unknown) {
    this.call.is.push([column, value]);
    return this;
  }

  order() {
    return this;
  }

  then(
    onFulfilled?: ((value: { data: RawRow[]; error: null }) => unknown) | null,
    onRejected?: (reason: unknown) => unknown
  ) {
    const columns =
      this.call.select === undefined || this.call.select === '*'
        ? null
        : this.call.select.split(',').map((column) => column.trim());
    const data = rows
      .filter((row) => this.call.eq.every(([column, value]) => row[column] === value))
      .filter((row) =>
        this.call.is.every(([column, value]) =>
          value === null ? row[column] == null : row[column] === value
        )
      )
      .map((row) =>
        columns
          ? Object.fromEntries(
              columns.filter((column) => column in row).map((column) => [column, row[column]])
            )
          : row
      );
    return Promise.resolve({ data, error: null }).then(onFulfilled, onRejected);
  }
}

const adminClient = {
  from: vi.fn((table: string) => {
    const call: QueryCall = { table, eq: [], is: [] };
    calls.push(call);
    return new FakeQuery(call);
  }),
};

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/supabase', () => ({
  getAdminSupabase: () => adminClient,
}));

vi.mock('@/backend/config/spendtrack', async () => {
  const { createSpendtrackRepository } = await import('@/backend/repositories/spendtrack');
  return {
    createSpendtrackService: (client: unknown) => ({
      getDefaultCategories: () =>
        createSpendtrackRepository(
          client as Parameters<typeof createSpendtrackRepository>[0]
        ).getDefaultCategories(),
    }),
  };
});

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({ cap: async () => {} }),
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({ session: async () => ({ user: null, client: null }) });
});

import { GET } from '@/app/spendtrack/api/categories/default/route';

const DEFAULT_ROW = {
  id: 'c-default',
  user_id: null,
  name: 'أخرى',
  color_hex: '#AEB6BF',
  is_default: true,
  created_at: '2026-01-01T00:00:00.000Z',
  client_id: '11111111-1111-7111-8111-111111111111',
  updated_at: '2026-01-02T00:00:00.000Z',
  deleted_at: null,
  server_updated_at: '2026-01-03T00:00:00.000Z',
};

const MEMBER_MARKED_ROW = {
  ...DEFAULT_ROW,
  id: 'c-member',
  user_id: '00000000-0000-0000-0000-000000000001',
  name: 'Injected',
};

const DELETED_DEFAULT_ROW = {
  ...DEFAULT_ROW,
  id: 'c-deleted',
  deleted_at: '2026-01-04T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  rows = [DEFAULT_ROW, MEMBER_MARKED_ROW, DELETED_DEFAULT_ROW];
});

describe('GET /spendtrack/api/categories/default', () => {
  it('returns only ownerless live defaults without member ids in the response keys', async () => {
    const request = new NextRequest('http://localhost/spendtrack/api/categories/default');
    const response = await GET(request, { params: Promise.resolve({}) });
    const body = (await response.json()) as { categories: Array<Record<string, unknown>> };

    expect(response.status).toBe(200);
    expect(body.categories).toHaveLength(1);
    expect(body.categories[0]).toMatchObject({
      id: 'c-default',
      name: 'أخرى',
      colorHex: '#AEB6BF',
    });
    for (const row of body.categories) {
      expect(Object.keys(row)).not.toContain('user_id');
      expect(Object.keys(row)).not.toContain('client_id');
    }
  });

  it('selects an explicit projection and requires user_id to be null', async () => {
    const request = new NextRequest('http://localhost/spendtrack/api/categories/default');
    await GET(request, { params: Promise.resolve({}) });

    const call = calls.find((entry) => entry.table === 'categories');
    expect(call?.select).toBeDefined();
    expect(call?.select).not.toContain('user_id');
    expect(call?.select).not.toContain('client_id');
    expect(call?.is).toContainEqual(['user_id', null]);
    expect(call?.is).toContainEqual(['deleted_at', null]);
    expect(call?.eq).toContainEqual(['is_default', true]);
  });
});
