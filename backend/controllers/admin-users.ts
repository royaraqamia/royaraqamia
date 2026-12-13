import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError } from '@/backend/transport/authenticated-handler';
import { createAdminUsersService } from '@/backend/config/users';
import { AdminUsersSearchSchema } from '@/shared/contracts/users';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';

export async function listAdminUsers(
  _identity: AdminIdentity,
  query: {
    search?: string;
    limit?: number | string;
  }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = AdminUsersSearchSchema.safeParse(query);
      if (!parsed.success) {
        return jsonResult(400, { users: [], error: 'معايير البحث غير صالحة' });
      }
      const users = await createAdminUsersService().list(
        parsed.data.search ?? '',
        parsed.data.limit
      );
      return jsonResult(200, { users });
    },
    { whenFailed: { success: false, error: 'تعذر تحميل المستخدمين.' } }
  );
}
