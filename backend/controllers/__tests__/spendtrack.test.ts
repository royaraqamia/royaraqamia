import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetAuthUser = vi.fn();
const mockCap = vi.fn();
const mockService = {
  getTransactions: vi.fn(),
  getSyncSnapshot: vi.fn(),
  isLiveExpenseReplay: vi.fn(),
  isLiveCategoryReplay: vi.fn(),
  createExpense: vi.fn(),
  createCategory: vi.fn(),
  getBudget: vi.fn(),
  setBudget: vi.fn(),
};

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => {
      const { user, supabase } = await mockGetAuthUser();
      return { user, client: supabase };
    },
  });
});

vi.mock('@/backend/config/spendtrack', () => ({
  createSpendtrackService: () => mockService,
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    meter: async (_subject: unknown, _action: string, run: () => Promise<unknown>) => run(),
    meterMany: async (_u: string, _a: string, _c: number, run: () => Promise<unknown>) => run(),
    reserve: async () => 'event-1',
    release: async () => {},
    cap: mockCap,
    caps: async () => ({ plan: 'free', unlimited: false, caps: {} }),
    report: async () => ({ recorded: 0, alreadyRecorded: 0, refused: 0 }),
  }),
}));

import {
  createCategory,
  createExpense,
  getExpenses,
  setBudget,
  syncSpendtrack,
} from '@/backend/controllers/spendtrack';
import { OwnedItemCapReachedError } from '@/backend/services/plans/usage-service';
import { unauthorized } from '@/backend/transport/refusal';
import { OWNED_ITEMS } from '@/shared/contracts/plans';

const CLIENT_ID = '11111111-1111-7111-8111-111111111111';

describe('spendtrack controller', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue({
      user: { id: 'u-1', email: 'a@b.com' },
      supabase: {},
    });
    mockService.getTransactions.mockResolvedValue({ expenses: [{ id: 'e-1' }] });
    mockService.isLiveExpenseReplay.mockResolvedValue(false);
    mockService.isLiveCategoryReplay.mockResolvedValue(false);
    mockService.createExpense.mockResolvedValue(undefined);
    mockService.createCategory.mockResolvedValue(undefined);
    mockService.setBudget.mockResolvedValue(undefined);
    mockCap.mockResolvedValue(undefined);
  });

  it('returns 401 with the product body when there is no session user', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, supabase: {} });

    const result = await getExpenses(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 401, body: unauthorized().body }));
    expect(mockService.getTransactions).not.toHaveBeenCalled();
  });

  it('scopes the query to the session user id', async () => {
    const result = await getExpenses(new URLSearchParams({ limit: '5' }));

    expect(result).toMatchObject({ status: 200 });
    expect(mockService.getTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-1', pageSize: 5 })
    );
  });

  it('maps a domain rejection on createExpense to 400 with the message', async () => {
    mockService.createExpense.mockRejectedValue(
      new Error('مجموع التقسيمات يجب أن يساوي المبلغ الإجمالي')
    );

    const result = await createExpense({ amount: 10, category_id: 'c-1', date: '2026-01-01' });

    expect(result).toEqual(
      expect.objectContaining({
        status: 400,
        body: { error: 'مجموع التقسيمات يجب أن يساوي المبلغ الإجمالي' },
      })
    );
  });

  it('keeps the revalidation hint on a successful expense creation', async () => {
    const result = await createExpense({ amount: 10, category_id: 'c-1', date: '2026-01-01' });

    expect(result).toEqual(
      expect.objectContaining({
        status: 200,
        body: { success: true },
        revalidate: [{ path: '/spendtrack', type: 'layout' }],
      })
    );
  });

  it('lets a replayed expense through at the cap and writes nothing new', async () => {
    mockService.isLiveExpenseReplay.mockResolvedValue(true);
    mockCap.mockRejectedValue(new OwnedItemCapReachedError(OWNED_ITEMS.expenses, 5, 5));

    const result = await createExpense({
      amount: 10,
      category_id: 'c-1',
      date: '2026-01-01',
      clientId: CLIENT_ID,
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockService.isLiveExpenseReplay).toHaveBeenCalledWith('u-1', CLIENT_ID);
    expect(mockCap).not.toHaveBeenCalled();
    expect(mockService.createExpense).toHaveBeenCalled();
  });

  it('refuses an expense with a new client id at the cap', async () => {
    mockCap.mockRejectedValue(new OwnedItemCapReachedError(OWNED_ITEMS.expenses, 5, 5));

    const result = await createExpense({
      amount: 10,
      category_id: 'c-1',
      date: '2026-01-01',
      clientId: CLIENT_ID,
    });

    expect(result).toMatchObject({ status: 402, body: { code: 'owned_item_cap' } });
    expect(mockService.createExpense).not.toHaveBeenCalled();
  });

  it('lets a replayed category through at the cap', async () => {
    mockService.isLiveCategoryReplay.mockResolvedValue(true);
    mockCap.mockRejectedValue(new OwnedItemCapReachedError(OWNED_ITEMS.expenseCategories, 5, 5));

    const result = await createCategory({
      name: 'Food',
      color_hex: '#aabbcc',
      clientId: CLIENT_ID,
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockCap).not.toHaveBeenCalled();
    expect(mockService.createCategory).toHaveBeenCalled();
  });

  it('maps a category failure to 500, preserving the distinct status', async () => {
    mockService.createCategory.mockRejectedValue(new Error('فشل'));

    const result = await createCategory({ name: 'Food', color_hex: '#aabbcc' });

    expect(result).toEqual(expect.objectContaining({ status: 500, body: { error: 'فشل' } }));
  });

  it('returns the sync snapshot scoped to the session user', async () => {
    const snapshot = {
      categories: [],
      expenses: [{ id: 'e-1', deletedAt: '2026-10-10T00:00:00.000Z' }],
      budgets: [],
      recurring: [],
    };
    mockService.getSyncSnapshot.mockResolvedValue(snapshot);

    const result = await syncSpendtrack(new URLSearchParams());

    expect(result).toMatchObject({ status: 200, body: snapshot });
    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', null);
  });

  it('passes the since cursor through to the sync snapshot', async () => {
    mockService.getSyncSnapshot.mockResolvedValue({
      categories: [],
      expenses: [],
      budgets: [],
      recurring: [],
      cursor: '2026-10-11T00:00:00.000Z',
    });

    await syncSpendtrack(new URLSearchParams({ since: '2026-10-10T00:00:00.000Z' }));

    expect(mockService.getSyncSnapshot).toHaveBeenCalledWith('u-1', '2026-10-10T00:00:00.000Z');
  });

  it('refuses an unparseable cursor before touching the store', async () => {
    const result = await syncSpendtrack(new URLSearchParams({ since: 'not-a-date' }));

    expect(result).toEqual(expect.objectContaining({ status: 400 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('401s the sync snapshot without a session', async () => {
    mockGetAuthUser.mockResolvedValue({ user: null, supabase: {} });

    const result = await syncSpendtrack(new URLSearchParams());

    expect(result).toEqual(expect.objectContaining({ status: 401 }));
    expect(mockService.getSyncSnapshot).not.toHaveBeenCalled();
  });

  it('maps a budget rejection to 400', async () => {
    mockService.setBudget.mockRejectedValue(new Error('مبلغ غير صالح'));

    const result = await setBudget({ month: '2026-01', amount: -1 });

    expect(result).toEqual(
      expect.objectContaining({ status: 400, body: { error: 'مبلغ غير صالح' } })
    );
  });
});
