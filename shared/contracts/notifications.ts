import { z } from 'zod';
import { UserIdsSchema } from '@/shared/contracts/users';

export * from '@/shared/contracts/notifications-constants';

export const NotificationTypeSchema = z.enum([
  'certificate_issued',
  'habit_reminder',
  'recovery_nudge',
  'expense_alert',
  'link_clicked',
  'system_announcement',
  'training_application',
  'consultation_booking',
  'project_request',
  'retainer_request',
  'subscription_request',
  'chat_request',
  'new_follower',
  'post_published',
  'post_comment',
]);

export type NotificationType = z.infer<typeof NotificationTypeSchema>;

/**
 * The metadata a row's destination is derived from (`notificationTarget`).
 *
 * Only the identifiers one target needs are typed: a notification's metadata is
 * a JSON column producers fill differently per type, and the app decodes this
 * shape to answer "where does the row lead" rather than to redraw the payload.
 * Unknown keys are ignored by both decoders.
 */
export const NotificationMetadataSchema = z.object({
  certificateCode: z.string().optional(),
  conversationId: z.string().optional(),
  username: z.string().optional(),
  slug: z.string().optional(),
  post_slug: z.string().optional(),
  comment_id: z.string().optional(),
});

export const NotificationSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  type: NotificationTypeSchema,
  title: z.string(),
  body: z.string().nullable(),
  metadata: NotificationMetadataSchema,
  is_read: z.boolean(),
  created_at: z.string(),
  read_at: z.string().nullable(),
});

/** The body `/api/notifications` answers, and the app's notification list reads. */
export const NotificationsResponseSchema = z.object({
  notifications: z.array(NotificationSchema),
});

export type NotificationsResponse = z.infer<typeof NotificationsResponseSchema>;

/**
 * The unread count behind the shell's notification control (#659).
 *
 * `/api/notifications/unread-count` answers `{ count }` with `Cache-Control: no-store`,
 * and a guest is answered zero rather than 401 - the bell is chrome, so the answer
 * it draws has to exist for everyone. Both clients read this one shape.
 *
 * The server stops counting at 100 (#1652): the badge distinguishes 0..99 from
 * `99+`, so a body of 100 means "100 or more" and both clients draw `99+`. A
 * smaller count is exact, and the aria-label and the badge say that same number.
 */
export const UnreadNotificationCountSchema = z.object({
  count: z.coerce.number().int().nonnegative(),
});

export type UnreadNotificationCount = z.infer<typeof UnreadNotificationCountSchema>;

export interface Notification {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  metadata: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
  read_at: string | null;
}

export interface NotificationCreateInput {
  user_id: string;
  type: NotificationType;
  title: string;
  body?: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationWithMeta extends Notification {
  timeAgo: string;
}

export const AnnouncementSendSchema = z.object({
  title: z.string().trim().min(1, 'العنوان مطلوب').max(120, 'العنوان طويل جداً'),
  body: z.string().trim().max(1000, 'نص الإعلان طويل جداً').optional(),
  userIds: UserIdsSchema.optional(),
});

export type AnnouncementSendInput = z.infer<typeof AnnouncementSendSchema>;
