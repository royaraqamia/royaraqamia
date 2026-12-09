import 'server-only';

import { unstable_cache } from 'next/cache';
import { getPublicSupabase } from '@/backend/config/supabase';
import { SupabaseUsageRepository } from '@/backend/repositories/plans/usage-repository';
import { logger } from '@/backend/shared/logger';
import type { PlanCatalog, PlanLimit, PlanQuota } from '@/shared/contracts/plans';

const PLAN_CATALOG_SECONDS = 300;

/**
 * The owned-item caps, as the migration seeds them. `visitorCap` is what a
 * visitor may hold on the device; zero means the product needs an account.
 */
const FALLBACK_LIMITS: PlanLimit[] = [
  { key: 'habits', label: 'العادات', visitorCap: 1, freeCap: 5, proCap: 50, sortOrder: 10 },
  { key: 'expenses', label: 'المصروفات', visitorCap: 1, freeCap: 5, proCap: 50, sortOrder: 20 },
  {
    key: 'expense_categories',
    label: 'فئات المصروفات',
    visitorCap: 1,
    freeCap: 5,
    proCap: 50,
    sortOrder: 30,
  },
  { key: 'budgets', label: 'الميزانيات', visitorCap: 1, freeCap: 5, proCap: 50, sortOrder: 40 },
  {
    key: 'short_links',
    label: 'الروابط المختصرة',
    visitorCap: 1,
    freeCap: 5,
    proCap: 50,
    sortOrder: 50,
  },
  {
    key: 'community_drafts',
    label: 'مسودات المنشورات',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 60,
  },
  {
    key: 'community_published',
    label: 'المنشورات المنشورة',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 70,
  },
  {
    key: 'community_tags',
    label: 'وسوم المنشورات',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 80,
  },
  {
    key: 'community_categories',
    label: 'فئات المنشورات',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 90,
  },
  {
    key: 'quran_bookmarks',
    label: 'علامات القرآن',
    visitorCap: 1,
    freeCap: 5,
    proCap: 50,
    sortOrder: 100,
  },
  {
    key: 'mcp_connected_apps',
    // Compatibility row for old ledgers; no new connection is capped by it.
    label: 'تطبيقات MCP المتصلة',
    visitorCap: 0,
    freeCap: 2147483647,
    proCap: 2147483647,
    sortOrder: 110,
  },
  {
    key: 'mcp_inbound_apps',
    label: 'تطبيقات MCP (شهريًّا)',
    visitorCap: 0,
    freeCap: 1,
    proCap: 10,
    sortOrder: 111,
  },
  {
    key: 'mcp_outbound_apps',
    label: 'تطبيقات خارجيَّة (شهريًّا)',
    visitorCap: 0,
    freeCap: 1,
    proCap: 10,
    sortOrder: 112,
  },
  { key: 'notes', label: 'الملاحظات', visitorCap: 1, freeCap: 5, proCap: 50, sortOrder: 115 },
  {
    key: 'chat_groups',
    label: 'المحادثات الجماعية',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 120,
  },
  {
    key: 'flashcard_decks',
    label: 'مجموعات الاستذكار',
    visitorCap: 1,
    freeCap: 5,
    proCap: 50,
    sortOrder: 150,
  },
  {
    key: 'flashcards',
    label: 'بطاقات الاستذكار',
    visitorCap: 5,
    freeCap: 100,
    proCap: 10000,
    sortOrder: 160,
  },
];

/** The per-plan numbers that are neither a row nor an action. */
const FALLBACK_QUOTAS: PlanQuota[] = [
  {
    key: 'news.story.cards',
    label: 'عدد الأخبار في الصفحة',
    visitorCap: 1,
    freeCap: 5,
    proCap: 50,
    sortOrder: 10,
  },
  {
    key: 'news.sources',
    label: 'مصادر أخبار مختارة',
    visitorCap: 0,
    freeCap: 5,
    proCap: 50,
    sortOrder: 20,
  },
];

/**
 * The copy the pricing page falls back to when the catalog cannot be read.
 *
 * The database is the source of truth for enforcement (ADR-0093) and the
 * migration seeds exactly these rows. This copy exists for one narrow case: the
 * public pricing page must still render its numbers during a database outage (or
 * a local build with no database at all). If the two drift, the seeded tables
 * win — a stale page is a copy problem, not an entitlement one.
 */
const CATALOG_FALLBACK: PlanCatalog = {
  settings: {
    priceCents: 1000,
    currency: 'USD',
    durationDays: 30,
  },
  limits: FALLBACK_LIMITS,
  counters: [
    {
      key: 'scanner.scan',
      label: 'مسح رمز',
      window: 'daily',
      visitorCap: 1,
      freeCap: 5,
      proCap: 50,
      sortOrder: 30,
    },
    {
      key: 'quran.surah.read',
      label: 'قراءة سورة في اليوم',
      window: 'daily',
      visitorCap: 1,
      freeCap: 5,
      proCap: 50,
      sortOrder: 40,
    },
    {
      key: 'chat.agent.turn',
      label: 'سؤال للمساعد الذكي',
      window: 'daily',
      visitorCap: 0,
      freeCap: 5,
      proCap: 300,
      sortOrder: 50,
      secondaryWindow: 'monthly',
      secondaryVisitorCap: 0,
      secondaryFreeCap: 30,
      secondaryProCap: 300,
    },
    {
      key: 'mcp.call',
      label: 'استدعاء تطبيق خارجي',
      window: 'lifetime',
      visitorCap: 0,
      freeCap: 2147483647,
      proCap: 2147483647,
      sortOrder: 60,
    },
    {
      key: 'web.search',
      label: 'بحث في الويب',
      window: 'daily',
      visitorCap: 0,
      freeCap: 5,
      proCap: 15,
      sortOrder: 70,
    },
    {
      key: 'keyboard.rewrite',
      label: 'إعادة صياغة من لوحة المفاتيح',
      window: 'daily',
      visitorCap: 0,
      freeCap: 5,
      proCap: 50,
      sortOrder: 80,
    },
  ],
  quotas: FALLBACK_QUOTAS,
};

/**
 * The public pricing catalog. Read on the anon client because the three catalog
 * tables are public reads; cached for five minutes so a page visit never pays
 * for four queries twice.
 */
export const loadPlanCatalog = unstable_cache(
  async (): Promise<PlanCatalog> => {
    try {
      const repository = new SupabaseUsageRepository(getPublicSupabase());
      const [settings, limits, counters, quotas] = await Promise.all([
        repository.getSettings(),
        repository.listLimits(),
        repository.listCounters(),
        repository.listQuotas(),
      ]);

      return { settings, limits, counters, quotas };
    } catch (error) {
      logger.warn('Plan catalog read failed; serving the fallback copy', {
        error: String(error),
      });
      return CATALOG_FALLBACK;
    }
  },
  ['plan-catalog'],
  { revalidate: PLAN_CATALOG_SECONDS }
);
