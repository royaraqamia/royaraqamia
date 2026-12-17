/** The project-requests contract's values, apart from its schemas. */

import type {
  ProjectRequestBudgetRange,
  ProjectRequestStatus,
  ProjectRequestTimeline,
  ProjectRequestType,
} from './project-requests';

export const PROJECT_REQUEST_TYPES = ['website', 'app'] as const;

/** The advertised tiers: a plain website or an app with a Backend. */
export const PROJECT_REQUEST_TYPE_NAMES: Record<ProjectRequestType, string> = {
  website: 'موقع',
  app: 'تطبيق',
};

/** The Backend qualifier shown beneath each tier's name. */
export const PROJECT_REQUEST_TYPE_BACKEND_LABELS: Record<ProjectRequestType, string> = {
  website: 'بدون Backend',
  app: 'مع Backend',
};

/** The labels the advertised tiers are sold under in the البناء section. */
export const PROJECT_REQUEST_TYPE_LABELS: Record<ProjectRequestType, string> = {
  website: `${PROJECT_REQUEST_TYPE_NAMES.website} (${PROJECT_REQUEST_TYPE_BACKEND_LABELS.website})`,
  app: `${PROJECT_REQUEST_TYPE_NAMES.app} (${PROJECT_REQUEST_TYPE_BACKEND_LABELS.app})`,
};

/**
 * The advertised starting prices the البناء section sells under: a website
 * without Backend, and an app with Backend. Single source for the homepage
 * cards, the /request-project summary and the budget brackets below.
 */
export const PROJECT_REQUEST_WEBSITE_START_PRICE_USD = 300;

export const PROJECT_REQUEST_APP_START_PRICE_USD = 600;

/**
 * Budget brackets anchored on the advertised starting prices, so a prospective
 * Client signals a range instead of guessing at a number. Stored as the stable
 * key; the Admin list shows the label. The keys are persisted on rows, so they
 * stay fixed even if the prices move — only the labels follow the constants.
 */
export const PROJECT_REQUEST_BUDGET_RANGES = [
  'under-300',
  '300-600',
  '600-1200',
  'over-1200',
] as const;

const usd = (value: number): string => value.toLocaleString('en-US');

export const PROJECT_REQUEST_BUDGET_RANGE_LABELS: Record<ProjectRequestBudgetRange, string> = {
  'under-300': `أقل من $${usd(PROJECT_REQUEST_WEBSITE_START_PRICE_USD)}`,
  '300-600': `$${usd(PROJECT_REQUEST_WEBSITE_START_PRICE_USD)} – $${usd(
    PROJECT_REQUEST_APP_START_PRICE_USD
  )}`,
  '600-1200': `$${usd(PROJECT_REQUEST_APP_START_PRICE_USD)} – $${usd(
    PROJECT_REQUEST_APP_START_PRICE_USD * 2
  )}`,
  'over-1200': `أكثر من $${usd(PROJECT_REQUEST_APP_START_PRICE_USD * 2)}`,
};

export const PROJECT_REQUEST_TIMELINES = [
  'within-a-month',
  'one-to-three-months',
  'three-to-six-months',
  'flexible',
] as const;

export const PROJECT_REQUEST_TIMELINE_LABELS: Record<ProjectRequestTimeline, string> = {
  'within-a-month': 'خلال شهر',
  'one-to-three-months': 'شهر – ثلاثة أشهر',
  'three-to-six-months': 'ثلاثة أشهر - ستَّة أشهر',
  flexible: 'مرن',
};

export const PROJECT_REQUEST_STATUSES = ['new', 'contacted', 'quoted', 'won', 'lost'] as const;

export const PROJECT_REQUEST_STATUS_LABELS: Record<ProjectRequestStatus, string> = {
  new: 'جديد',
  contacted: 'تمَّ التواصل',
  quoted: 'تمَّ إرسال العرض',
  won: 'مكسوب',
  lost: 'خسارة',
};

/** Reference codes are quoted in the WhatsApp handoff — `PRJ-2026-A7K2M9QX`. */
export const PROJECT_REQUEST_REFERENCE_CODE_REGEX = /^PRJ-\d{4}-[A-Z0-9]{8}$/;

/**
 * Bounds for the project description, matching the Consultation topic bound.
 * The floor is an anti-junk guard, not a quality gate: the Admin triages the
 * submitted text.
 */
export const PROJECT_REQUEST_DESCRIPTION_MIN = 30;

export const PROJECT_REQUEST_DESCRIPTION_MAX = 2000;

// ------------------------------------------------------------
// Entity
// ------------------------------------------------------------
