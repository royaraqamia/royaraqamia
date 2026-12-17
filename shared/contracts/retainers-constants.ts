/** The retainers contract's values, apart from its schemas. */

import type { RetainerStatus } from './retainers';

export const RETAINER_STATUSES = ['new', 'contacted', 'active', 'paused', 'ended'] as const;

export const RETAINER_STATUS_LABELS: Record<RetainerStatus, string> = {
  new: 'جديد',
  contacted: 'تمّ التواصل',
  active: 'نشط',
  paused: 'متوقّف مؤقّتًا',
  ended: 'منتهٍ',
};

/** Reference codes are quoted in the WhatsApp handoff — `RET-2026-A7K2M9QX`. */
export const RETAINER_REFERENCE_CODE_REGEX = /^RET-\d{4}-[A-Z0-9]{8}$/;

/**
 * The advertised monthly figure, and the default the `retainers` table stores.
 * It records the agreed terms, not a charge: nothing is collected on the site.
 */
export const RETAINER_DEFAULT_MONTHLY_FEE_USD = 150;

/**
 * Bounds for the two required prose fields, matching the Consultation topic
 * bound. The floors are anti-junk guards, not quality gates: the Admin triages
 * the submitted text.
 */
export const RETAINER_CURRENT_PROJECTS_MIN = 30;

export const RETAINER_CURRENT_PROJECTS_MAX = 2000;

export const RETAINER_NEEDS_MIN = 30;

export const RETAINER_NEEDS_MAX = 2000;

/** Optional, so it only carries a ceiling — the floor would reject a one-word name. */
export const RETAINER_COMPANY_MAX = 120;

export const RETAINER_NOTES_MAX = 2000;

/**
 * The ceiling the `retainers.monthly_fee_usd` column can actually hold: it is
 * `numeric(10, 2)`, so eight digits before the point. The agreement is money, so
 * the schema agrees with the column rather than inventing a product ceiling —
 * and it rejects sub-cent precision instead of letting Postgres round silently.
 */
export const RETAINER_MONTHLY_FEE_MAX = 99_999_999.99;

/**
 * Today as an ISO date (`YYYY-MM-DD`), read in UTC — the same frame `isIsoDate`
 * validates in, and deterministic server-side, where the request is finally
 * accepted or rejected.
 *
 * The form shares it so the `min` hint and the schema agree; the schema remains
 * the authority because a browser attribute is trivially bypassed.
 */
export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}
