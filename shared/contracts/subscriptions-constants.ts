/** The subscriptions contract's values, apart from its schemas. */

import type { SubscriptionRequestStatus } from './subscriptions';

export const SUBSCRIPTION_REQUEST_STATUSES = ['new', 'contacted', 'activated', 'declined'] as const;

export const SUBSCRIPTION_REQUEST_STATUS_LABELS: Record<SubscriptionRequestStatus, string> = {
  new: 'جديد',
  contacted: 'تمّ التواصل',
  activated: 'مُفعَّل',
  declined: 'غير مكتمل',
};

/** Reference codes are quoted back over WhatsApp — `SUB-2026-A7K2M9QX`. */
export const SUBSCRIPTION_REFERENCE_CODE_PREFIX = 'SUB';

export const SUBSCRIPTION_REFERENCE_CODE_REGEX = /^SUB-\d{4}-[A-Z0-9]{8}$/;

/** The only plan this form sells; the free plan needs no request. */
export const SUBSCRIPTION_PLAN = 'pro' as const;

export const SUBSCRIPTION_NAME_MAX = 120;

// ------------------------------------------------------------
// Entity
// ------------------------------------------------------------
