import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError } from '@/backend/transport/authenticated-handler';
import { announcementIntent, createNotificationFanout } from '@/backend/config/notifications';
import { createAdminEmailBroadcaster } from '@/backend/config/emails';
import { BroadcastSendSchema } from '@/shared/contracts/emails';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

export async function broadcastMessage(
  _identity: AdminIdentity,
  body: {
    title?: unknown;
    body?: unknown;
    userIds?: unknown;
    channels?: unknown;
  }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const validated = BroadcastSendSchema.safeParse(body);
      if (!validated.success) {
        return jsonResult(400, {
          success: false,
          error: validated.error.issues[0]?.message ?? 'بيانات غير صالحة',
        });
      }

      const { title, body: content, userIds, channels } = validated.data;
      const withNotification = channels?.notification ?? true;
      const withEmail = channels?.email ?? false;

      const sent = withNotification
        ? await createNotificationFanout()(
            { type: 'system_announcement', title, body: content || undefined },
            announcementIntent(userIds)
          )
        : 0;
      const emailsSent = withEmail
        ? await createAdminEmailBroadcaster()({ subject: title, body: content }, userIds)
        : 0;

      return jsonResult(200, { success: true, sent, emailsSent });
    },
    { whenFailed: { success: false, error: 'فشل إرسال الإعلان' } }
  );
}
