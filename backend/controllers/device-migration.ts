import { createDeviceMigrationService } from '@/backend/config/device-migration';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { logger } from '@/backend/shared/logger';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { forbidden } from '@/backend/transport/refusal';
import { resolveBearerOrSessionUser } from '@/backend/transport/session-or-bearer-handler';
import {
  DeviceMigrationAccessSchema,
  DeviceMigrationCleanupTokenSchema,
  DeviceMigrationConfirmSchema,
  DeviceMigrationUploadSchema,
  countDeviceMigrationRecords,
} from '@/shared/contracts/device-migration';
import {
  DeviceMigrationCleanupUnprovenError,
  DeviceMigrationConfirmedError,
  DeviceMigrationExpiredError,
  DeviceMigrationNotFoundError,
  DeviceMigrationUnprovenError,
} from '@/backend/services/device/device-migration-service';

/** The one user id inside a `user:<uuid>` identity, or null for a guest. */
function identityUserId(identity: string): string | null {
  return identity.startsWith('user:') ? identity.slice('user:'.length) : null;
}

/**
 * The refusals the pull and the confirmation share. A missing or finished row
 * is a 404/410 the client can stop retrying on; an unproven identity is the
 * refusal envelope, because a signed-in caller met a row that is not theirs.
 */
function migrationRefusal(error: unknown): HttpResult {
  if (error instanceof DeviceMigrationNotFoundError) {
    return jsonResult(404, {
      success: false,
      code: 'device_migration_missing',
      error: 'لا توجد نسخة بهذا المعرِّف. ربَّما انتهت المدَّة أو حُذفت بعد اكتمال النَّقل.',
    });
  }
  if (error instanceof DeviceMigrationExpiredError) {
    return jsonResult(410, {
      success: false,
      code: 'device_migration_expired',
      error: 'انتهت مدَّة نسخة الجهاز. أعد فتح صفحة النَّقل من التَّطبيق.',
    });
  }
  if (error instanceof DeviceMigrationConfirmedError) {
    return jsonResult(410, {
      success: false,
      code: 'device_migration_finished',
      error: 'اكتمل نقل هذه النُّسخة وحُذفت.',
    });
  }
  if (error instanceof DeviceMigrationCleanupUnprovenError) {
    return forbidden({
      code: 'device_migration_unproven',
      error: 'لا يثبت هذا الطَّلب أنَّ النُّسخة من هذا الجهاز. أعد فتح صفحة النَّقل من التَّطبيق.',
    });
  }
  if (error instanceof DeviceMigrationUnprovenError) {
    return forbidden({
      code: 'device_migration_unproven',
      error: 'هذه النُّسخة تخصُّ حسابًا آخر. سجِّل الدُّخول بالحساب نفسه ثم أعد المحاولة.',
    });
  }
  logger.error('[device-migration] read failed', { error: String(error) });
  return jsonResult(503, {
    success: false,
    error: 'تعذَّر قراءة نسخة الجهاز الآن. أعد المحاولة بعد قليل.',
  });
}

/**
 * Hands the bundle one identity's copy (#2514, ADR-0283).
 *
 * Public for the guest half: the bundle at `https://localhost` has no cookie
 * for this origin, so the guest row is pulled by its 128-bit id alone. A
 * `user:` row is readable only with the session that owns it — the page's
 * cookie, or the Bearer the bundle mints (phase 7) — which is the sign-in the
 * issue says must prove the identity.
 */
export async function pullDeviceMigration(
  body: unknown,
  authorization: string | null = null
): Promise<HttpResult> {
  const parsed = DeviceMigrationAccessSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResult(400, {
      success: false,
      code: 'device_migration_invalid',
      error: 'طلب نقل غير صالح.',
    });
  }

  const user = await resolveBearerOrSessionUser(authorization);
  try {
    const result = await createDeviceMigrationService().pull({
      migrationId: parsed.data.migrationId,
      userId: user?.id ?? null,
    });

    logger.info('[device-migration] pulled', {
      migrationId: result.migrationId,
      identity: result.identity,
      databases: result.payload.databases.length,
    });

    return jsonResult(200, result);
  } catch (error) {
    return migrationRefusal(error);
  }
}

/**
 * The old origin's page asks whether the bundle pulled, and records that it
 * deleted its copy. It deletes only after `consumed` is true, which is the
 * pull's own mark — never the page's decision.
 */
export async function confirmDeviceMigration(
  body: unknown,
  authorization: string | null = null
): Promise<HttpResult> {
  const parsed = DeviceMigrationConfirmSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResult(400, {
      success: false,
      code: 'device_migration_invalid',
      error: 'طلب نقل غير صالح.',
    });
  }

  // The bundle confirms its own pull with the Bearer token (#2509); the old
  // origin's page still presents the session cookie when it cleans up. Both
  // also need the device's cleanup token, guest or member (#2571).
  const user = await resolveBearerOrSessionUser(authorization);
  try {
    const result = await createDeviceMigrationService().confirm({
      migrationId: parsed.data.migrationId,
      userId: user?.id ?? null,
      cleanupToken: parsed.data.cleanupToken,
    });

    logger.info('[device-migration] confirmed', {
      migrationId: parsed.data.migrationId,
      identity: result.identity,
      consumed: result.consumed,
    });

    return jsonResult(200, result);
  } catch (error) {
    return migrationRefusal(error);
  }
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
  const { payload: rawPayload, cleanupToken: rawCleanupToken } =
    typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (() => {
          const { cleanupToken, ...payload } = body as Record<string, unknown>;
          return { payload, cleanupToken };
        })()
      : { payload: body, cleanupToken: undefined };

  const parsed = DeviceMigrationUploadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return jsonResult(400, { success: false, error: 'بيانات النَّقل غير صالحة.' });
  }

  let cleanupToken: string | undefined;
  if (rawCleanupToken !== undefined) {
    const token = DeviceMigrationCleanupTokenSchema.safeParse(rawCleanupToken);
    if (!token.success) {
      return jsonResult(400, { success: false, error: 'بيانات النَّقل غير صالحة.' });
    }
    cleanupToken = token.data;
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
      cleanupToken,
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
