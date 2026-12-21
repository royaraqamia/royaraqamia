import type { HomeServiceKey } from '@/shared/contracts/home-services-catalog';

/**
 * The door's app surfaces as the chunks they already are (ADR-0151), in one
 * list because two would drift.
 *
 * `HomeAppSurface` builds its `dynamic()` boundaries from these answers and
 * the door's warm-up asks the same imports for the bytes, so a tab that can be
 * drawn is always a tab that can be warmed — a new app cannot join the strip
 * without joining both. Each entry is a lazy `import()`: nothing here runs when
 * the module is read.
 *
 * The map is a `Record` over the catalog, so a key added to the strip without
 * an import is a type error rather than a tab that silently cannot warm.
 */
export const HOME_SURFACE_CHUNKS = {
  '/news': () => import('@/frontend/ui/news/news-surface'),
  '/rates': () => import('@/frontend/ui/rates/rates-surface'),
  '/scan': () => import('@/frontend/ui/scan/scan-surface'),
  '/quran': () => import('@/frontend/ui/quran/quran-surface'),
  '/athkar': () => import('@/frontend/ui/athkar/athkar-surface'),
  '/linksnap': () => import('@/frontend/ui/linksnap/linksnap-surface'),
  '/habitflow': () => import('@/frontend/ui/habitflow/habitflow-surface'),
  '/spendtrack': () => import('@/frontend/ui/spendtrack/spendtrack-surface'),
  '/notes': () => import('@/frontend/ui/notes/notes-surface'),
  '/cards': () => import('@/frontend/ui/flashcards/flashcards-surface'),
  '/calculator': () => import('@/frontend/ui/calculator/calculator-surface'),
} as const satisfies Record<HomeServiceKey, () => Promise<unknown>>;
