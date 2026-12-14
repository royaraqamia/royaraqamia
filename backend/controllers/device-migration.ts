import { createDeviceMigrationService } from '@/backend/config/device-migration';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { logger } from '@/backend/shared/logger';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  DeviceMigrationUploadSchema,
  countDeviceMigrationRecords,
} from '@/shared/contracts/device-migration';

/** The one user id inside a `user:<uuid>` identity, or null for a guest. */
function identityUserId(identity: string): string | null {
  return identity.startsWith('user:') ? identity.slice('user:'.length) : null;
}

/**
 * Accepts one identity's device data, uploaded by the old origin's migration
 * page (#2514, ADR-0283).
 *
 * The identity is *recorded*, never trusted: a `user:<id>` upload is marked
 * proven only when the session cookie on this origin names the same id. Without
 * a session the row is kept unproven — an expired cookie must not lose a queued
 * write — and phase 10's pull refuses it until a sign-in proves it. A guest's
 * payload carries no id at all and is claimed at the first sign-in.
 *
 * The body was parsed by the contract and bounded by the route's ceiling; this
 * controller adds the one identity rule, records, and answers with the id the
 * device will pull with. It logs sizes and counts, never a record.
 */
export async function recordDeviceMigration(body: unknown): Promise<HttpResult> {
  const parsed = DeviceMigrationUploadSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResult(400, { success: false, error: 'بيانات النَّقل غير صالحة.' });
  }

  const payload = parsed.data;
  const claimedUserId = identityUserId(payload.identity);
  const { user } = await getOptionalUser();
  const proven = claimedUserId !== null && user?.id === claimedUserId;

  try {
    const result = await createDeviceMigrationService().record({
      payload,
      proven,
      userId: proven ? claimedUserId : null,
    });

    logger.info('[device-migration]', {
      migrationId: result.migrationId,
      identity: payload.identity,
      proven,
      bytes: new TextEncoder().encode(JSON.stringify(payload)).length,
      databases: payload.databases.length,
      records: countDeviceMigrationRecords(payload),
    });

    return jsonResult(200, result);
  } catch (error) {
    logger.error('[device-migration] record failed', { error: String(error) });
    return jsonResult(503, {
      success: false,
      error: 'تعذَّر حفظ نسخة الجهاز الآن. أعد المحاولة أو أكمل من التَّطبيق لاحقًا.',
    });
  }
}
