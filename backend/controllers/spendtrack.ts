import { createSpendtrackService } from '@/backend/config/spendtrack';
import { createPlanGate } from '@/backend/config/plans';
import { getAdminSupabase } from '@/backend/config/supabase';
import { errorResultAt } from '@/backend/middleware/http';
import { SPENDTRACK_CSV_SERVER_COPY } from '@/backend/services/spendtrack/spendtrack-csv-copy';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  jsonResult,
  type HttpResult,
  type RevalidationHint,
} from '@/backend/transport/http-result';
import { messageError } from '@/backend/transport/authenticated-handler';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import type {
  SpendtrackCategoryInput,
  SpendtrackCategoryUpdateInput,
  SpendtrackExpenseInput,
} from '@/backend/services/spendtrack/spendtrack-service';
import type { RecurringExpenseInput } from '@/shared/contracts/spendtrack';
import { SPENDTRACK_BUDGET_SERVER_COPY } from '@/backend/services/spendtrack/budget-copy';
import { parseSyncCursor } from '@/shared/contracts/sync';

const SPENDTRACK_LAYOUT_REVALIDATION: RevalidationHint[] = [
  { path: '/spendtrack', type: 'layout' },
];

/** Offline write metadata an Outbox replay carries (ADR-0029, ticket #162). */
function offlineWriteFields(body: Record<string, unknown>): {
  clientId?: string;
  updatedAt?: string;
} {
  const clientId =
    body.clientId === undefined || body.clientId === null ? undefined : String(body.clientId);
  const updatedAt = typeof body.updatedAt === 'string' ? body.updatedAt : undefined;
  return { clientId, updatedAt };
}

/** `deletedAt` present means the write carries a tombstone decision (null = resurrect). */
function offlineDeleteField(body: Record<string, unknown>): { deletedAt?: string | null } {
  if (!('deletedAt' in body)) return {};
  return { deletedAt: body.deletedAt === null ? null : String(body.deletedAt) };
}

/** The `updatedAt` a delete replay carries so the tombstone keeps write order. */
function offlineDeleteMeta(body: Record<string, unknown>): { updatedAt?: string } {
  return typeof body.updatedAt === 'string' ? { updatedAt: body.updatedAt } : {};
}

export async function getExpenses(query: URLSearchParams): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const offset = Number(query.get('offset') ?? 0);
      const limit = Number(query.get('limit') ?? 20);
      const start = query.get('start') ?? '';
      const end = query.get('end') ?? '';
      const categories = (query.get('categories') ?? '').split(',').filter(Boolean);
      const sort = query.get('sort') ?? '';
      const search = query.get('search') ?? undefined;

      const { expenses } = await createSpendtrackService(supabase).getTransactions({
        userId,
        start,
        end,
        filterCategories: categories,
        sort,
        pageSize: limit,
        offset,
        search,
      });

      return jsonResult(200, { expenses });
    },
    { mapError: messageError(500, 'فشل تحميل المصاريف') }
  );
}

/**
 * The full owned SpendTrack snapshot for on-open reconciliation (ADR-0028),
 * including tombstones so another device's deletes land here. Uncapped.
 */
export async function syncSpendtrack(query: URLSearchParams): Promise<HttpResult> {
  const parsed = parseSyncCursor(query.get('since'));
  if (!parsed.ok) {
    return jsonResult(400, { success: false, error: 'تاريخ المزامنة غير صالح.' });
  }
  const since = parsed.since;

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const snapshot = await createSpendtrackService(supabase).getSyncSnapshot(userId, since);
      return jsonResult(200, snapshot);
    },
    { mapError: messageError(500, 'فشل مزامنة بيانات المصاريف') }
  );
}

export async function exportExpenses(query: URLSearchParams): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const start = query.get('start') ?? '';
      const end = query.get('end') ?? '';
      const categories = (query.get('categories') ?? '').split(',').filter(Boolean);
      const catFilter: string[] | null = categories.length > 0 ? categories : null;

      const content = await createSpendtrackService(supabase).getExportCsv(
        userId,
        start,
        end,
        catFilter
      );

      return jsonResult(200, { content });
    },
    { mapError: messageError(500, SPENDTRACK_CSV_SERVER_COPY.exportFailed) }
  );
}

export async function importExpenses(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const content = String(body.content ?? '');
      if (!content.trim()) {
        return jsonResult(400, { error: 'لا يوجد محتوى للاستيراد' });
      }

      const result = await createSpendtrackService(supabase).importExpensesCsv(userId, content);
      return jsonResult(200, result, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(500, SPENDTRACK_CSV_SERVER_COPY.failed) }
  );
}

export async function createExpense(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const { amount, category_id, date, description, currency, splits } = body;
      const service = createSpendtrackService(supabase);
      const meta = offlineWriteFields(body);

      // A replay whose row is already live holds its slot; only a first write
      // (or a tombstone revival) checks the cap (ADR-0075).
      if (!(await service.isLiveExpenseReplay(userId, meta.clientId))) {
        await createPlanGate().cap(userId, OWNED_ITEMS.expenses);
      }

      await service.createExpense(userId, {
        amount: amount as SpendtrackExpenseInput['amount'],
        category_id: category_id as SpendtrackExpenseInput['category_id'],
        date: date as SpendtrackExpenseInput['date'],
        description: (description ?? null) as SpendtrackExpenseInput['description'],
        currency: (currency ?? null) as SpendtrackExpenseInput['currency'],
        splits: splits as SpendtrackExpenseInput['splits'],
        ...meta,
      });

      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: errorResultAt(400, 'فشل إنشاء المصروف') }
  );
}

export async function updateExpense(
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const { amount, category_id, date, description, currency, splits } = body;

      await createSpendtrackService(supabase).updateExpense(id, userId, {
        amount: amount as SpendtrackExpenseInput['amount'],
        category_id: category_id as SpendtrackExpenseInput['category_id'],
        date: date as SpendtrackExpenseInput['date'],
        description: (description ?? null) as SpendtrackExpenseInput['description'],
        currency: (currency ?? null) as SpendtrackExpenseInput['currency'],
        splits: (splits ?? null) as SpendtrackExpenseInput['splits'],
        ...offlineWriteFields(body),
        ...offlineDeleteField(body),
      });

      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل تحديث المصروف') }
  );
}

export async function deleteExpense(
  id: string,
  body: Record<string, unknown> = {}
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createSpendtrackService(supabase).deleteExpense(id, userId, offlineDeleteMeta(body));
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل حذف المصروف') }
  );
}

export async function getBudget(month: string, categoryId?: string): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const budget = await createSpendtrackService(supabase).getBudget(userId, month, categoryId);
      return jsonResult(200, { budget });
    },
    { mapError: messageError(500, 'فشل تحميل الميزانية') }
  );
}

export async function setBudget(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const month = String(body.month ?? '');
      const amount = Number(body.amount);
      const categoryId =
        body.categoryId === undefined || body.categoryId === null
          ? undefined
          : String(body.categoryId);

      const service = createSpendtrackService(supabase);
      // An update to an existing month/category is not a new slot, so the cap
      // only guards the first budget written for a pair.
      const existing = await service.getBudget(userId, month, categoryId);
      if (!existing) await createPlanGate().cap(userId, OWNED_ITEMS.budgets);

      await service.setBudget(userId, month, amount, categoryId, offlineWriteFields(body));
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: errorResultAt(400, SPENDTRACK_BUDGET_SERVER_COPY.saveError) }
  );
}

export async function deleteBudget(
  month: string,
  categoryId?: string,
  body: Record<string, unknown> = {}
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createSpendtrackService(supabase).deleteBudget(
        userId,
        month,
        categoryId,
        offlineDeleteMeta(body)
      );
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل حذف الميزانية') }
  );
}

function parseRecurringInput(body: Record<string, unknown>) {
  return {
    amount: Number(body.amount),
    category_id: String(body.category_id ?? ''),
    description: (body.description ?? null) as string | null,
    day_of_month: Number(body.day_of_month),
    start_month: String(body.start_month ?? ''),
    ...offlineWriteFields(body),
    ...offlineDeleteField(body),
  } satisfies RecurringExpenseInput & {
    clientId?: string;
    updatedAt?: string;
    deletedAt?: string | null;
  };
}

export async function getRecurringExpenses(): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const recurring = await createSpendtrackService(supabase).getRecurringExpenses(userId);
      return jsonResult(200, { recurring });
    },
    { mapError: messageError(500, 'فشل تحميل المصاريف المتكررة') }
  );
}

export async function createRecurringExpense(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const created = await createSpendtrackService(supabase).createRecurringExpense(
        userId,
        parseRecurringInput(body)
      );
      return jsonResult(
        200,
        { success: true, recurring: created },
        { revalidate: SPENDTRACK_LAYOUT_REVALIDATION }
      );
    },
    { mapError: messageError(400, 'فشل إنشاء المصروف المتكرر') }
  );
}

export async function updateRecurringExpense(
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createSpendtrackService(supabase).updateRecurringExpense(
        id,
        userId,
        parseRecurringInput(body)
      );
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل تحديث المصروف المتكرر') }
  );
}

export async function deleteRecurringExpense(
  id: string,
  body: Record<string, unknown> = {}
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createSpendtrackService(supabase).deleteRecurringExpense(
        id,
        userId,
        offlineDeleteMeta(body)
      );
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل حذف المصروف المتكرر') }
  );
}

export async function createCategory(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const name = String(body.name ?? '').trim();
      const colorHex = String(body.color_hex ?? '').trim();
      const service = createSpendtrackService(supabase);
      const meta = offlineWriteFields(body);

      // A replay whose category is already live holds its slot (ADR-0075).
      if (!(await service.isLiveCategoryReplay(userId, meta.clientId))) {
        await createPlanGate().cap(userId, OWNED_ITEMS.expenseCategories);
      }

      await service.createCategory(userId, {
        name,
        colorHex,
        ...meta,
      } satisfies SpendtrackCategoryInput);

      return jsonResult(
        200,
        { success: true },
        {
          revalidate: SPENDTRACK_LAYOUT_REVALIDATION,
        }
      );
    },
    { mapError: errorResultAt(500, 'فشل إنشاء التصنيف') }
  );
}

export async function updateCategory(
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const name = String(body.name ?? '').trim();
      const colorHex = String(body.color_hex ?? '').trim();

      await createSpendtrackService(supabase).updateCategory(id, userId, {
        name,
        colorHex,
        ...offlineWriteFields(body),
        ...offlineDeleteField(body),
      } satisfies SpendtrackCategoryUpdateInput);

      return jsonResult(
        200,
        { success: true },
        {
          revalidate: SPENDTRACK_LAYOUT_REVALIDATION,
        }
      );
    },
    { mapError: messageError(500, 'فشل تحديث التصنيف') }
  );
}

export async function deleteCategory(
  id: string,
  body: Record<string, unknown> = {}
): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createSpendtrackService(supabase).deleteCategory(id, userId, offlineDeleteMeta(body));

      return jsonResult(
        200,
        { success: true },
        {
          revalidate: SPENDTRACK_LAYOUT_REVALIDATION,
        }
      );
    },
    { mapError: messageError(500, 'فشل حذف التصنيف') }
  );
}

export async function getCurrency(): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const currency = await createSpendtrackService(supabase).getCurrency(userId);
      return jsonResult(200, { currency });
    },
    { mapError: messageError(500, 'فشل تحميل العملة') }
  );
}

/**
 * The shared default categories, readable without a session (#449). The guest
 * dashboard is a static shell seeded from the Local Store now, so the defaults
 * it used to get from the RSC loader arrive through this never-cache read.
 * Default rows carry no `user_id`, which is why the read uses the admin client.
 */
export async function getDefaultCategories(): Promise<HttpResult> {
  try {
    const service = createSpendtrackService(getAdminSupabase());
    return jsonResult(200, { categories: await service.getDefaultCategories() });
  } catch (error) {
    return messageError(500, 'فشل تحميل التصنيفات الافتراضيَّة')(error);
  }
}

export async function updateCurrency(body: Record<string, unknown>): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const code = String(body.currency ?? '');
      await createSpendtrackService(supabase).updateCurrency(userId, code);
      return jsonResult(200, { success: true }, { revalidate: SPENDTRACK_LAYOUT_REVALIDATION });
    },
    { mapError: messageError(400, 'فشل حفظ العملة') }
  );
}
