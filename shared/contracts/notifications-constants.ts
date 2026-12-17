/** The notifications contract's values, apart from its schemas. */

import type { NotificationType } from './notifications';

/**
 * Where a notification leads (#1676).
 *
 * One entry per type, read by the push builder, the web list and the app's
 * generated `targetOf`, so a destination is changed in one place. `path` is a
 * template: `{key}` is filled from the row's metadata and encoded as one path
 * segment. `path: null` is a row that only marks itself read; `fallbackPath` is
 * where a banner lands in that case (a push cannot be a no-op) and where a
 * templated path lands when the identifier is missing.
 */
export interface NotificationDestination {
  path: string | null;
  metadataKey?: string;
  fallbackPath?: string;
}

/**
 * The one destination table. Total on purpose: adding a type to
 * `NotificationTypeSchema` without a row here is a compile error, not a row
 * that silently goes nowhere.
 */
export const NOTIFICATION_DESTINATIONS: Record<NotificationType, NotificationDestination> = {
  certificate_issued: {
    path: '/verify/{certificateCode}',
    metadataKey: 'certificateCode',
    fallbackPath: '/verify',
  },
  habit_reminder: { path: '/habitflow' },
  recovery_nudge: { path: '/habitflow' },
  expense_alert: { path: '/spendtrack' },
  link_clicked: { path: '/linksnap' },
  system_announcement: { path: null, fallbackPath: '/' },
  training_application: { path: '/admin/training/applications' },
  consultation_booking: { path: '/admin/consultations/bookings' },
  project_request: { path: '/admin/clients/project-requests' },
  retainer_request: { path: '/admin/clients/retainers' },
  subscription_request: { path: '/admin/plans/requests' },
  chat_request: {
    path: '/chats/{conversationId}',
    metadataKey: 'conversationId',
    fallbackPath: '/chats',
  },
  new_follower: {
    path: '/u/{username}',
    metadataKey: 'username',
    fallbackPath: '/notifications',
  },
  post_published: {
    path: '/community/{slug}',
    metadataKey: 'slug',
    fallbackPath: '/community',
  },
  // A reply points at the thread, not just the post (#1576). The page owns the
  // `comments` anchor; the app's shell normalizes the fragment away and opens
  // the same post screen a card's `/community/<slug>#comments` link opens.
  post_comment: {
    path: '/community/{post_slug}#comments',
    metadataKey: 'post_slug',
    fallbackPath: '/community',
  },
};

/** The path one row leads to, or `null` when the row only marks itself read. */
export function notificationDestinationPath(
  type: NotificationType,
  metadata?: Record<string, unknown> | null
): string | null {
  const destination = NOTIFICATION_DESTINATIONS[type];
  if (destination.path === null) return null;
  if (!destination.metadataKey) return destination.path;
  const value = metadata?.[destination.metadataKey];
  if (typeof value !== 'string' || value.trim().length === 0) {
    return destination.fallbackPath ?? null;
  }
  return destination.path.replace(`{${destination.metadataKey}}`, encodeURIComponent(value.trim()));
}
