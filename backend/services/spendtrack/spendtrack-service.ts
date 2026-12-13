import type { SpendtrackRepository } from '@/backend/repositories/spendtrack/spendtrack-repository';
import { SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY } from '@/backend/services/spendtrack/spendtrack-expense-dialog-copy';
import { logger } from '@/backend/shared/logger';
import {
  DEFAULT_CURRENCY,
  formatMoney,
  isExpenseCurrency,
  type CurrencyCode,
} from '@/shared/currency';
import { SPENDTRACK_EXPENSE_ALERT_COPY } from '@/backend/services/spendtrack/expense-alert-copy';
import type {
  Category,
  CategoryBudget,
  RecurringExpense,
  RecurringExpenseInput,
  SpendImportResult,
  SpendInsights,
  SpendtrackSyncSnapshot,
  SpendtrackTransactionsQuery,
  SpendtrackTransactionsResult,
} from '@/shared/contracts/spendtrack';
import {
  calculateInsights,
  previousPeriodRange,
} from '@/backend/services/spendtrack/spend-insights';
import {
  buildCsv,
  colorFromName,
  parseCsv,
  stripCsvHeader,
  type SpendExportRow,
} from '@/backend/services/spendtrack/spendtrack-csv';

export interface SpendtrackCategoryInput {
  name: string;
  colorHex: string;
  clientId?: string | null;
  updatedAt?: string;
}

export interface SpendtrackCategoryUpdateInput extends SpendtrackCategoryInput {
  deletedAt?: string | null;
}

export interface SpendtrackExpenseInput {
  amount: number;
  category_id: string;
  date: string;
  description: string | null;
  currency?: string | null;
  splits?: { category_id: string; amount: number; clientId?: string | null }[];
  clientId?: string | null;
  updatedAt?: string;
}

/**
 * A patch: only the fields the caller supplies are validated and written, so a
 * partial edit (for example a description-only change) leaves the omitted
 * columns alone (ticket #253).
 */
export type SpendtrackExpenseUpdateInput = Partial<SpendtrackExpenseInput> & {
  deletedAt?: string | null;
};

export interface SpendtrackOfflineMeta {
  updatedAt?: string;
}

export interface SpendtrackBudgetMeta {
  clientId?: string | null;
  updatedAt?: string;
}

/**
 * One budget alert the service decided to raise. Delivery — the rate limit and
 * the notification row — belongs to the composition root, so this carries the
 * words and the facts it reports, nothing about how they are sent (#2332).
 */
export interface ExpenseAlert {
  userId: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  /** The rate-limit key: one overall alert and one per category, per month. */
  key: string;
}

/** The last day of a `YYYY-MM` month, as `daysInMonth` needs no timezone. */
function daysInMonth(month: string): number {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year!, mon!, 0).getDate();
}

/**
 * A real calendar day, not just the right shape: `2026-02-30` and `2026-13-45`
 * matched the old `YYYY-MM-DD` test, reached the single batch insert, and made
 * Postgres reject the whole file (issue #1264). A parsed date only counts when
 * it round-trips to the same string.
 */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export class SpendtrackService {
  constructor(
    private readonly repository: SpendtrackRepository,
    private readonly onExpenseAlert?: (alerts: ExpenseAlert[]) => void
  ) {}

  async getUserCategories(userId: string): Promise<Category[]> {
    return this.repository.getUserCategories(userId);
  }

  async getDefaultCategories(): Promise<Category[]> {
    return this.repository.getDefaultCategories();
  }

  async getSyncSnapshot(userId: string, since?: string | null): Promise<SpendtrackSyncSnapshot> {
    return this.repository.getSyncSnapshot(userId, since);
  }

  async getTotalExpenses(
    userId: string,
    start: string,
    end: string,
    catFilter: string[] | null
  ): Promise<number | null> {
    return this.repository.getTotalExpenses(userId, start, end, catFilter);
  }

  async getCategoryBreakdown(
    userId: string,
    start: string,
    end: string,
    catFilter: string[] | null
  ): Promise<{ categoryId: string; colorHex: string; name: string; total: number }[] | null> {
    return this.repository.getCategoryBreakdown(userId, start, end, catFilter);
  }

  async getDailyTotals(
    userId: string,
    start: string,
    end: string,
    catFilter: string[] | null
  ): Promise<{ date: string; total: number }[] | null> {
    return this.repository.getDailyTotals(userId, start, end, catFilter);
  }

  async getInsights(
    userId: string,
    start: string,
    end: string,
    catFilter: string[] | null
  ): Promise<SpendInsights> {
    const [total, breakdown, prevTotal] = await Promise.all([
      this.repository.getTotalExpenses(userId, start, end, catFilter),
      this.repository.getCategoryBreakdown(userId, start, end, catFilter),
      (async () => {
        const prev = previousPeriodRange(start, end);
        return this.repository.getTotalExpenses(userId, prev.start, prev.end, catFilter);
      })(),
    ]);

    return calculateInsights({
      total: total ?? 0,
      breakdown: breakdown ?? [],
      start,
      end,
      prevPeriodTotal: prevTotal,
    });
  }

  async getExportCsv(
    userId: string,
    start: string,
    end: string,
    catFilter: string[] | null
  ): Promise<string> {
    const expenses = await this.repository.getAllExpenses(userId, start, end, catFilter);
    const rows: SpendExportRow[] = expenses.map((expense) => ({
      date: expense.date,
      amount: expense.amount,
      category: expense.categories?.name ?? '',
      description: expense.description,
    }));
    return buildCsv(rows);
  }

  async importExpensesCsv(userId: string, content: string): Promise<SpendImportResult> {
    const rows = parseCsv(stripCsvHeader(content));
    const categories = await this.repository.getUserCategories(userId);
    const byName = new Map<string, string>();
    for (const category of categories) {
      byName.set(category.name.trim().toLowerCase(), category.id);
    }

    const errors: SpendImportResult['errors'] = [];
    const validRows: {
      amount: number;
      category_id: string;
      date: string;
      description: string | null;
    }[] = [];
    const toCreateNames = new Set<string>();

    rows.forEach((row, index) => {
      const rowNumber = index + 1;
      let error: string | null = null;
      if (!row.date || !isCalendarDate(row.date)) error = 'تاريخ غير صالح';
      else if (isNaN(row.amount) || row.amount <= 0) error = 'مبلغ غير صالح';
      else if (!row.category.trim()) error = SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY.categoryRequired;
      if (error) {
        errors.push({ row: rowNumber, message: error });
        return;
      }
      const name = row.category.trim();
      let categoryId = byName.get(name.toLowerCase());
      if (!categoryId) {
        toCreateNames.add(name);
        categoryId = `pending:${name.toLowerCase()}`;
      }
      validRows.push({
        amount: row.amount,
        category_id: categoryId,
        date: row.date,
        description: row.description && row.description.trim() ? row.description.trim() : null,
      });
    });

    if (toCreateNames.size > 0) {
      for (const name of toCreateNames) {
        await this.repository.createCategory({
          user_id: userId,
          name,
          colorHex: colorFromName(name),
        });
      }
      const refreshed = await this.repository.getUserCategories(userId);
      for (const category of refreshed) {
        byName.set(category.name.trim().toLowerCase(), category.id);
      }
      for (const insert of validRows) {
        if (insert.category_id.startsWith('pending:')) {
          const resolved = byName.get(insert.category_id.slice('pending:'.length));
          if (resolved) insert.category_id = resolved;
        }
      }
    }

    const rowsToInsert = validRows.filter((insert) => !insert.category_id.startsWith('pending:'));
    const imported = rowsToInsert.length;
    const skipped = rows.length - imported - errors.length;
    await this.repository.createExpensesMany(
      rowsToInsert.map((insert) => ({ user_id: userId, ...insert }))
    );

    return { imported, skipped, errors };
  }

  async getTransactions(query: SpendtrackTransactionsQuery): Promise<SpendtrackTransactionsResult> {
    return this.repository.getTransactions(query);
  }

  private async validateSplits(
    splits: NonNullable<SpendtrackExpenseInput['splits']>,
    totalAmount: number | undefined,
    userId: string
  ): Promise<void> {
    if (splits.length === 0) return;
    if (totalAmount === undefined) {
      throw new Error('مجموع التقسيمات يجب أن يساوي المبلغ الإجمالي');
    }

    const seen = new Set<string>();
    let sum = 0;
    for (const split of splits) {
      if (!split.category_id) throw new Error('التصنيف مطلوب في التقسيم');
      if (isNaN(split.amount) || split.amount <= 0) throw new Error('مبلغ التقسيم غير صالح');
      if (seen.has(split.category_id)) throw new Error('لا يمكن تكرار التصنيف في التقسيم');
      seen.add(split.category_id);
      sum += split.amount;
    }
    if (Math.abs(sum - totalAmount) > 0.01) {
      throw new Error('مجموع التقسيمات يجب أن يساوي المبلغ الإجمالي');
    }
    const allowed = await this.repository.getUserCategories(userId);
    const allowedIds = new Set(allowed.map((category) => category.id));
    for (const split of splits) {
      if (!allowedIds.has(split.category_id)) throw new Error('تصنيف غير مسموح في التقسيم');
    }
  }

  private async validateExpenseInput(input: SpendtrackExpenseInput, userId: string): Promise<void> {
    if (isNaN(input.amount) || input.amount <= 0) {
      throw new Error('مبلغ غير صالح');
    }
    if (!input.category_id) {
      throw new Error(SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY.categoryRequired);
    }
    if (!input.date) {
      throw new Error('التاريخ مطلوب');
    }

    const currency = input.currency ?? null;
    if (currency !== null && !isExpenseCurrency(currency)) {
      throw new Error('عملة غير مدعومة');
    }

    await this.validateSplits(input.splits ?? [], input.amount, userId);
  }

  /**
   * A patch validates only what the caller provided (ticket #253): an omitted
   * `amount`/`category_id`/`date` is neither rejected as empty nor written as a
   * placeholder, so an untouched column keeps its stored value.
   */
  private async validateExpensePatch(
    input: SpendtrackExpenseUpdateInput,
    userId: string
  ): Promise<void> {
    if (input.amount !== undefined && (isNaN(input.amount) || input.amount <= 0)) {
      throw new Error('مبلغ غير صالح');
    }
    if (input.category_id !== undefined && !input.category_id) {
      throw new Error(SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY.categoryRequired);
    }
    if (input.date !== undefined && !input.date) {
      throw new Error('التاريخ مطلوب');
    }

    const currency = input.currency ?? null;
    if (currency !== null && !isExpenseCurrency(currency)) {
      throw new Error('عملة غير مدعومة');
    }

    await this.validateSplits(input.splits ?? [], input.amount, userId);
  }

  /**
   * Whether a create replay names a row the account already holds live. A
   * tombstoned row does not count: the write is not an update of a live slot
   * (ADR-0075).
   */
  async isLiveExpenseReplay(userId: string, clientId?: string | null): Promise<boolean> {
    if (!clientId) return false;
    const existing = await this.repository.findExpenseByClientId(userId, clientId);
    return Boolean(existing && !existing.deletedAt);
  }

  async isLiveCategoryReplay(userId: string, clientId?: string | null): Promise<boolean> {
    if (!clientId) return false;
    const existing = await this.repository.findCategoryByClientId(userId, clientId);
    return Boolean(existing && !existing.deletedAt);
  }

  async createExpense(userId: string, input: SpendtrackExpenseInput): Promise<string> {
    await this.validateExpenseInput(input, userId);

    const id = await this.repository.createExpense({ user_id: userId, ...input });

    // Fire-and-forget: an alert is a side effect of the write, and four
    // aggregate reads must never delay or fail the expense itself.
    if (this.onExpenseAlert) {
      const month = input.date.slice(0, 7);
      void this.evaluateBudgetAlerts(userId, month, input.category_id)
        .then((alerts) => this.onExpenseAlert?.(alerts))
        .catch((err: unknown) => {
          logger.error('Failed to evaluate spendtrack budget alerts', {
            userId,
            month,
            error: String(err),
          });
        });
    }

    return id;
  }

  /**
   * What this member has spent this month and whether either budget is over.
   *
   * Every figure comes from the repository's aggregate reads, so the tombstone
   * predicate and the split allocation are the ones the dashboard already uses.
   * The composition root used to re-sum the rows itself, which counted deleted
   * expenses and deleted budgets (#2332).
   */
  async evaluateBudgetAlerts(
    userId: string,
    month: string,
    categoryId: string
  ): Promise<ExpenseAlert[]> {
    const start = `${month}-01`;
    const end = `${month}-${daysInMonth(month)}`;

    const [currency, total, breakdown, overallBudget, categoryBudget] = await Promise.all([
      // A currency read that fails must not cost the member the alert: the same
      // fail-open the notifier kept before the seam existed.
      this.repository.getUserCurrency(userId).catch(() => null),
      this.repository.getTotalExpenses(userId, start, end, null),
      this.repository.getCategoryBreakdown(userId, start, end, null),
      this.repository.getBudget(userId, month, null),
      categoryId ? this.repository.getBudget(userId, month, categoryId) : Promise.resolve(null),
    ]);

    const alerts: ExpenseAlert[] = [];
    const spent = total ?? 0;

    if (overallBudget !== null && spent > overallBudget) {
      alerts.push({
        userId,
        title: SPENDTRACK_EXPENSE_ALERT_COPY.monthExceededTitle,
        body: SPENDTRACK_EXPENSE_ALERT_COPY.monthExceededBody
          .replace('{spent}', formatMoney(spent, currency))
          .replace('{budget}', formatMoney(overallBudget, currency)),
        metadata: { month, total: spent, budget: overallBudget },
        key: `spendtrack:alert:${userId}:${month}`,
      });
    }

    const categorySpent =
      (breakdown ?? []).find((row) => row.categoryId === categoryId)?.total ?? 0;
    if (categoryBudget !== null && categorySpent > categoryBudget) {
      alerts.push({
        userId,
        title: SPENDTRACK_EXPENSE_ALERT_COPY.categoryExceededTitle,
        body: SPENDTRACK_EXPENSE_ALERT_COPY.categoryExceededBody
          .replace('{spent}', formatMoney(categorySpent, currency))
          .replace('{budget}', formatMoney(categoryBudget, currency)),
        metadata: { month, category_id: categoryId, total: categorySpent, budget: categoryBudget },
        key: `spendtrack:alert:${userId}:${month}-${categoryId}`,
      });
    }

    return alerts;
  }

  async getBudget(
    userId: string,
    month: string,
    categoryId?: string | null
  ): Promise<number | null> {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new Error('شهر غير صالح');
    }
    return this.repository.getBudget(userId, month, categoryId);
  }

  async setBudget(
    userId: string,
    month: string,
    amount: number,
    categoryId?: string | null,
    meta?: SpendtrackBudgetMeta
  ): Promise<void> {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new Error('شهر غير صالح');
    }
    if (isNaN(amount) || amount <= 0) {
      throw new Error('مبلغ غير صالح');
    }
    await this.repository.setBudget(userId, month, amount, categoryId, meta);
  }

  async deleteBudget(
    userId: string,
    month: string,
    categoryId?: string | null,
    meta?: SpendtrackOfflineMeta
  ): Promise<void> {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new Error('شهر غير صالح');
    }
    await this.repository.deleteBudget(userId, month, categoryId, meta);
  }

  async getCategoryBudgets(
    userId: string,
    month: string,
    categories: { id: string; name: string; colorHex: string }[]
  ): Promise<CategoryBudget[]> {
    const rows = await this.repository.getBudgets(userId, month);
    const byId = new Map<string, number>();
    for (const row of rows) {
      if (row.category_id) byId.set(row.category_id, row.amount);
    }
    return categories
      .map((cat) => ({
        categoryId: cat.id,
        name: cat.name,
        colorHex: cat.colorHex,
        budget: byId.get(cat.id) ?? null,
      }))
      .sort((a, b) => {
        if (a.budget === null && b.budget === null) return a.name.localeCompare(b.name);
        if (a.budget === null) return 1;
        if (b.budget === null) return -1;
        return b.budget - a.budget;
      });
  }

  async updateExpense(
    expenseId: string,
    userId: string,
    input: SpendtrackExpenseUpdateInput
  ): Promise<void> {
    await this.validateExpensePatch(input, userId);

    await this.repository.updateExpense(expenseId, userId, input);
  }

  async deleteExpense(
    expenseId: string,
    userId: string,
    meta?: SpendtrackOfflineMeta
  ): Promise<void> {
    await this.repository.deleteExpense(expenseId, userId, meta);
  }

  async createCategory(userId: string, input: SpendtrackCategoryInput): Promise<void> {
    this.validateCategoryInput(input);
    await this.repository.createCategory({
      user_id: userId,
      ...input,
      name: input.name.trim(),
    });
  }

  async updateCategory(
    categoryId: string,
    userId: string,
    input: SpendtrackCategoryUpdateInput
  ): Promise<void> {
    this.validateCategoryInput(input);
    await this.repository.updateCategory(categoryId, userId, {
      ...input,
      name: input.name.trim(),
    });
  }

  async deleteCategory(
    categoryId: string,
    userId: string,
    meta?: SpendtrackOfflineMeta
  ): Promise<void> {
    await this.repository.deleteCategory(categoryId, userId, meta);
  }

  async getRecurringExpenses(userId: string): Promise<RecurringExpense[]> {
    return this.repository.getRecurringExpenses(userId);
  }

  async createRecurringExpense(
    userId: string,
    input: RecurringExpenseInput & { clientId?: string | null; updatedAt?: string }
  ): Promise<RecurringExpense> {
    this.validateRecurringInput(input);
    return this.repository.createRecurringExpense(userId, input);
  }

  async updateRecurringExpense(
    expenseId: string,
    userId: string,
    input: RecurringExpenseInput & { updatedAt?: string; deletedAt?: string | null }
  ): Promise<void> {
    this.validateRecurringInput(input);
    await this.repository.updateRecurringExpense(expenseId, userId, input);
  }

  async deleteRecurringExpense(
    expenseId: string,
    userId: string,
    meta?: SpendtrackOfflineMeta
  ): Promise<void> {
    await this.repository.deleteRecurringExpense(expenseId, userId, meta);
  }

  async getCurrency(userId: string): Promise<CurrencyCode> {
    const stored = await this.repository.getUserCurrency(userId);
    return stored && isExpenseCurrency(stored) ? stored : DEFAULT_CURRENCY;
  }

  async updateCurrency(userId: string, code: string): Promise<void> {
    if (!isExpenseCurrency(code)) {
      throw new Error('عملة غير مدعومة');
    }
    await this.repository.setUserCurrency(userId, code);
  }

  private validateRecurringInput(input: RecurringExpenseInput): void {
    if (isNaN(input.amount) || input.amount <= 0) {
      throw new Error('مبلغ غير صالح');
    }
    if (!input.category_id) {
      throw new Error(SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY.categoryRequired);
    }
    if (
      !Number.isInteger(input.day_of_month) ||
      input.day_of_month < 1 ||
      input.day_of_month > 31
    ) {
      throw new Error('يوم الشهر غير صالح');
    }
    if (!/^\d{4}-\d{2}$/.test(input.start_month)) {
      throw new Error('شهر البداية غير صالح');
    }
  }

  private validateCategoryInput(input: SpendtrackCategoryInput): void {
    const name = input.name.trim();
    if (!name || name.length > 50) {
      throw new Error('الاسم مطلوب ويجب أن يكون أقل من 50 حرفًا');
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(input.colorHex)) {
      throw new Error('اللون غير صالح');
    }
  }
}
