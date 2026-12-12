import type { Notification } from '@/shared/contracts/notifications';
import { request } from '@/frontend/transport/http';
import {
  subscribeToPostgresChanges,
  type PostgresChangeHandlers,
} from '@/frontend/transport/supabase/realtime';

export function subscribeToNotificationChanges(
  userId: string,
  handlers: PostgresChangeHandlers,
  channel = 'notifications_realtime'
): () => void {
  return subscribeToPostgresChanges({
    channel,
    table: 'notifications',
    filter: `user_id=eq.${userId}`,
    handlers,
  });
}

export async function getNotifications(): Promise<Notification[]> {
  const data = await request<{ notifications: Notification[] }>('/api/notifications');
  return data.notifications ?? [];
}

export async function getUnreadCount(): Promise<number> {
  const data = await request<{ count: number }>('/api/notifications/unread-count');
  return data.count ?? 0;
}

/**
 * The bell's badge and the feed come from one request, so the shell resolves
 * the caller once instead of twice on every page.
 */
export async function getNotificationSummary(): Promise<{
  notifications: Notification[];
  count: number;
}> {
  const data = await request<{ notifications?: Notification[]; count?: number }>(
    '/api/notifications/summary'
  );
  return { notifications: data.notifications ?? [], count: data.count ?? 0 };
}

export async function markAsRead(id: string) {
  try {
    await request(`/api/notifications/${id}`, { method: 'PATCH' });
  } catch {
    throw new Error('فشل تحديث الإشعار');
  }
}

export async function markAllAsRead() {
  try {
    await request('/api/notifications', { method: 'PATCH' });
  } catch {
    throw new Error('فشل تحديث الإشعارات');
  }
}

export async function deleteNotification(id: string) {
  try {
    await request(`/api/notifications/${id}`, { method: 'DELETE' });
  } catch {
    throw new Error('فشل حذف الإشعار');
  }
}
