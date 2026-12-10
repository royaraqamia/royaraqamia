import { describe, it, expect, vi } from 'vitest';
import { SpendtrackService } from '@/backend/services/spendtrack/spendtrack-service';
import type { SpendtrackRepository } from '@/backend/repositories/spendtrack/spendtrack-repository';

/**
 * The budget alert's seam, held against the fixtures that exposed it (#2332).
 *
 * Deletion in SpendTrack is a tombstone (ADR-0029), so every aggregate read the
 * dashboard uses filters `deleted_at is null` — and the composition root used to
 * re-sum the rows itself without that predicate. The fake repository below
 * answers exactly the way the two RPCs and `getBudget` do, so a tombstoned row
 * that still counted would fail the assertion rather than the product.
 */

interface ExpenseRow {
  id: string;
  date: string;
  categoryId: string;
  amount: number;
  deletedAt: string | null;
}

interface SplitRow {
  expenseId: string;
  categoryId: string;
  amount: number;
  deletedAt: string | null;
}

interface BudgetRow {
  month: string;
  categoryId: string | null;
  amount: number;
  deletedAt: string | null;
}

interface Fixtures {
  expenses?: ExpenseRow[];
  splits?: SplitRow[];
  budgets?: BudgetRow[];
  currency?: string | null;
}

const EXPENSE = (overrides: Partial<ExpenseRow> = {}): ExpenseRow => ({
  id: 'e-1',
  date: '2026-08-10',
  categoryId: 'c-food',
  amount: 60,
  deletedAt: null,
  ...overrides,
});

function makeService(fixtures: Fixtures = {}) {
  const expenses = fixtures.expenses ?? [];
  const splits = fixtures.splits ?? [];
  const budgets = fixtures.budgets ?? [];

  const repository: SpendtrackRepository = {
    getUserCategories: vi.fn(),
    getDefaultCategories: vi.fn(),
    getSyncSnapshot: vi.fn(),
    findExpenseByClientId: vi.fn(),
    findCategoryByClientId: vi.fn(),
    // `get_total_expenses`: live expenses only.
    getTotalExpenses: vi.fn(async (_userId: string, start: string, end: string) =>
      expenses
        .filter((row) => row.deletedAt === null && row.date >= start && row.date <= end)
        .reduce((sum, row) => sum + row.amount, 0)
    ),
    // `get_category_breakdown`: live expense, live split allocation.
    getCategoryBreakdown: vi.fn(async (_userId: string, start: string, end: string) => {
      const totals = new Map<string, number>();
      const liveSplits = splits.filter((row) => row.deletedAt === null);
      for (const expense of expenses) {
        if (expense.deletedAt !== null || expense.date < start || expense.date > end) continue;
        const allocations = liveSplits.filter((split) => split.expenseId === expense.id);
        if (allocations.length === 0) {
          totals.set(expense.categoryId, (totals.get(expense.categoryId) ?? 0) + expense.amount);
          continue;
        }
        for (const split of allocations) {
          totals.set(split.categoryId, (totals.get(split.categoryId) ?? 0) + split.amount);
        }
      }
      return [...totals].map(([categoryId, total]) => ({
        categoryId,
        colorHex: '#000000',
        name: categoryId,
        total,
      }));
    }),
    getDailyTotals: vi.fn(),
    getTransactions: vi.fn(),
    getAllExpenses: vi.fn(),
    createExpense: vi.fn(),
    createExpensesMany: vi.fn(),
    updateExpense: vi.fn(),
    deleteExpense: vi.fn(),
    getBudget: vi.fn(async (_userId: string, month: string, categoryId?: string | null) => {
      const row = budgets
        .filter((budget) => budget.deletedAt === null && budget.month === month)
        .find((budget) => budget.categoryId === (categoryId ?? null));
      return row ? row.amount : null;
    }),
    setBudget: vi.fn(),
    getBudgets: vi.fn(),
    deleteBudget: vi.fn(),
    getRecurringExpenses: vi.fn(),
    createRecurringExpense: vi.fn(),
    updateRecurringExpense: vi.fn(),
    deleteRecurringExpense: vi.fn(),
    createCategory: vi.fn(),
    updateCategory: vi.fn(),
    deleteCategory: vi.fn(),
    getUserCurrency: vi.fn(async () => fixtures.currency ?? 'USD'),
    setUserCurrency: vi.fn(),
  };

  return { service: new SpendtrackService(repository), repository };
}

function monthEnd(month: string): string {
  const [year, mon] = month.split('-').map(Number);
  return `${month}-${String(new Date(year!, mon!, 0).getDate()).padStart(2, '0')}`;
}

describe('SpendtrackService.evaluateBudgetAlerts', () => {
  it('raises no alert for a tombstoned expense in the month', async () => {
    const { service } = makeService({
      expenses: [
        EXPENSE({ id: 'live', amount: 60 }),
        EXPENSE({ id: 'deleted', amount: 60, deletedAt: '2026-08-20T00:00:00Z' }),
      ],
      budgets: [{ month: '2026-08', categoryId: null, amount: 100, deletedAt: null }],
    });

    await expect(service.evaluateBudgetAlerts('u-1', '2026-08', 'c-food')).resolves.toEqual([]);
  });

  it('raises no alert for a tombstoned budget', async () => {
    const { service } = makeService({
      expenses: [EXPENSE({ amount: 200 })],
      budgets: [
        {
          month: '2026-08',
          categoryId: null,
          amount: 100,
          deletedAt: '2026-08-20T00:00:00Z',
        },
      ],
    });

    await expect(service.evaluateBudgetAlerts('u-1', '2026-08', 'c-food')).resolves.toEqual([]);
  });

  it("reports the month total the repository's aggregate reports", async () => {
    const { service, repository } = makeService({
      expenses: [
        EXPENSE({ id: 'live-1', amount: 90 }),
        EXPENSE({ id: 'live-2', amount: 70 }),
        EXPENSE({ id: 'deleted', amount: 500, deletedAt: '2026-08-20T00:00:00Z' }),
      ],
      budgets: [{ month: '2026-08', categoryId: null, amount: 100, deletedAt: null }],
    });

    const alerts = await service.evaluateBudgetAlerts('u-1', '2026-08', 'c-food');
    const total = await repository.getTotalExpenses('u-1', '2026-08-01', monthEnd('2026-08'), null);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.metadata).toEqual({ month: '2026-08', total, budget: 100 });
    expect(alerts[0]?.body).toContain('160.00');
    expect(alerts[0]?.body).not.toContain('660.00');
  });

  it('reports the category total the split allocation reports', async () => {
    const { service, repository } = makeService({
      expenses: [
        EXPENSE({ id: 'split', amount: 120, categoryId: 'c-food' }),
        EXPENSE({ id: 'tombstoned', amount: 400, categoryId: 'c-travel', deletedAt: 'x' }),
      ],
      splits: [{ expenseId: 'split', categoryId: 'c-travel', amount: 120, deletedAt: null }],
      budgets: [
        { month: '2026-08', categoryId: 'c-travel', amount: 100, deletedAt: null },
        { month: '2026-08', categoryId: null, amount: 1000, deletedAt: null },
      ],
    });

    const alerts = await service.evaluateBudgetAlerts('u-1', '2026-08', 'c-travel');
    const breakdown = await repository.getCategoryBreakdown(
      'u-1',
      '2026-08-01',
      monthEnd('2026-08'),
      null
    );

    expect(alerts.map((alert) => alert.metadata.category_id)).toEqual(['c-travel']);
    expect(alerts[0]?.metadata.total).toBe(
      breakdown?.find((row) => row.categoryId === 'c-travel')?.total
    );
  });

  it('keeps the one alert key per month and per category', async () => {
    const { service } = makeService({
      expenses: [EXPENSE({ amount: 200 })],
      budgets: [
        { month: '2026-08', categoryId: null, amount: 100, deletedAt: null },
        { month: '2026-08', categoryId: 'c-food', amount: 100, deletedAt: null },
      ],
    });

    const alerts = await service.evaluateBudgetAlerts('u-1', '2026-08', 'c-food');

    expect(alerts.map((alert) => alert.key)).toEqual([
      'spendtrack:alert:u-1:2026-08',
      'spendtrack:alert:u-1:2026-08-c-food',
    ]);
  });
});
