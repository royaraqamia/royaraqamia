import * as Sentry from '@sentry/nextjs';
import { createStatusGuard, parseAdminListQuery } from '@/backend/controllers/admin-list';
import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { HTTP_FAILURE_COPY } from '@/backend/transport/failure-copy';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { planRefusalResult } from '@/backend/middleware/http';
import { createDefaultTrainingApplicationService } from '@/backend/config/training';
import {
  TrainingApplicationClosedError,
  TrainingApplicationEnrolledError,
  TrainingApplicationNotFoundError,
  TrainingApplicationRateLimitError,
} from '@/backend/services/training/training-application-service';
import {
  AlreadyEnrolledError,
  CohortClosedError,
  CohortCourseMismatchError,
  CohortFullError,
  CohortNotFoundError,
  InvalidReleaseStatusError,
  NotEnrolledError,
} from '@/backend/shared/domain/training';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { zodFieldErrors } from '@/backend/shared/zod-field-errors';
import { isRepositoryError } from '@/backend/shared/repository-error';
import {
  TRAINING_APPLICATION_STATUSES,
  TrainingApplicationEditSchema,
  TrainingApplicationEnrollSchema,
  TrainingApplicationReleaseSchema,
  TrainingApplicationSchema,
  TrainingApplicationUpdateSchema,
  type TrainingApplication,
} from '@/shared/contracts/training';

interface ApplicationActionResult {
  success: boolean;
  data?: TrainingApplication;
  referenceCode?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const isApplicationStatus = createStatusGuard(TRAINING_APPLICATION_STATUSES);

// ------------------------------------------------------------
// Rate ceilings installed by the route descriptors (#2470)
// ------------------------------------------------------------

const APPLICATION_IP_LIMIT = 300;
const APPLICATION_EDIT_LIMIT = 20;
const APPLICATION_WINDOW_MS = 10 * 60_000;
const APPLICATION_RATE_LIMIT_MESSAGE =
  'تم تجاوز الحد المسموح من المحاولات. الرجاء المحاولة بعد قليل.';

/** The public application form's per-IP ceiling. */
export function trainingApplicationRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `training-apply:${ip}`,
    limit: APPLICATION_IP_LIMIT,
    windowMs: APPLICATION_WINDOW_MS,
    message: APPLICATION_RATE_LIMIT_MESSAGE,
    failClosed: true,
  };
}

/** A signed-in applicant's own edit ceiling. */
export function trainingApplicationEditRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `training-edit:${userId}`,
    limit: APPLICATION_EDIT_LIMIT,
    windowMs: APPLICATION_WINDOW_MS,
    message: APPLICATION_RATE_LIMIT_MESSAGE,
    failClosed: true,
  };
}

/**
 * Public and unauthenticated by design: prospective students are the coldest
 * audience on the site and requiring an account would cost the lead. Protected
 * by a per-IP rate limit. A signed-in visitor is attributed opportunistically
 * when a session happens to exist.
 */
export async function submitTrainingApplication(body: unknown, ip: string): Promise<HttpResult> {
  const parsed = TrainingApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResult(400, {
      success: false,
      error: 'تحقق من الحقول المدخلة.',
      fieldErrors: zodFieldErrors(parsed.error),
    } satisfies ApplicationActionResult);
  }

  try {
    const { user } = await getOptionalUser();
    const application = await createDefaultTrainingApplicationService().submit(parsed.data, {
      ip,
      userId: user?.id ?? null,
      ipRateLimitChecked: true,
    });

    return jsonResult(200, {
      success: true,
      referenceCode: application.reference_code,
    } satisfies ApplicationActionResult);
  } catch (error) {
    const refusal = planRefusalResult(error);
    if (refusal) return refusal;
    if (!isRepositoryError(error)) Sentry.captureException(error);

    if (error instanceof TrainingApplicationClosedError) {
      return jsonResult(400, {
        success: false,
        error: error.message,
      } satisfies ApplicationActionResult);
    }
    if (error instanceof TrainingApplicationRateLimitError) {
      return jsonResult(429, {
        success: false,
        error: error.message,
      } satisfies ApplicationActionResult);
    }

    return jsonResult(500, {
      success: false,
      error: HTTP_FAILURE_COPY.unexpected,
    } satisfies ApplicationActionResult);
  }
}

/**
 * The Training domain errors an Admin request may surface. Returning `null`
 * lets the Admin adapter fall back to its own `500` body.
 */
function mapTrainingApplicationError(error: unknown): HttpResult | null {
  if (error instanceof TrainingApplicationNotFoundError) {
    return jsonResult(404, {
      success: false,
      error: error.message,
    } satisfies ApplicationActionResult);
  }
  if (error instanceof CohortFullError) {
    return jsonResult(409, {
      success: false,
      error: 'اكتمل عدد المقاعد في هذه الدُّفعة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof CohortNotFoundError) {
    return jsonResult(404, {
      success: false,
      error: 'الدُّفعة المختارة غير موجودة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof CohortClosedError) {
    return jsonResult(400, {
      success: false,
      error: 'هذه الدُّفعة مُغلَقة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof CohortCourseMismatchError) {
    return jsonResult(400, {
      success: false,
      error: 'هذه الدُّفعة تخص دورةً أخرى غير دورة الطَّلب.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof AlreadyEnrolledError) {
    return jsonResult(409, {
      success: false,
      error: 'الطَّلب مُسجَّل بالفعل في دُفعة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof NotEnrolledError) {
    return jsonResult(409, {
      success: false,
      error: 'الطَّلب غير مُسجَّل في أي دُفعة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof InvalidReleaseStatusError) {
    return jsonResult(400, {
      success: false,
      error: 'حالة غير معروفة.',
    } satisfies ApplicationActionResult);
  }
  if (error instanceof TrainingApplicationEnrolledError) {
    return jsonResult(409, {
      success: false,
      error: error.message,
    } satisfies ApplicationActionResult);
  }
  if (error instanceof TrainingApplicationRateLimitError) {
    return jsonResult(429, {
      success: false,
      error: error.message,
    } satisfies ApplicationActionResult);
  }
  return null;
}

interface MyApplicationsResult {
  success: boolean;
  data?: TrainingApplication[];
  error?: string;
}

/**
 * The signed-in applicant's own applications. Account-gated rather than
 * anonymous: the account is what proves ownership.
 */
export async function listMyTrainingApplications(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const data = await createDefaultTrainingApplicationService().listMine(identity.userId);
      return jsonResult(200, { success: true, data } satisfies MyApplicationsResult);
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل طلباتك.' } }
  );
}

/** Edits one application the applicant owns; a guessed id yields the same `404`. */
export async function updateMyTrainingApplication(
  identity: SessionIdentity,
  id: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId } = identity;
      const parsed = TrainingApplicationEditSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقق من الحقول المدخلة.',
          fieldErrors: zodFieldErrors(parsed.error),
        } satisfies ApplicationActionResult);
      }

      const data = await createDefaultTrainingApplicationService().updateOwned(
        userId,
        id,
        parsed.data,
        { rateLimitChecked: true }
      );
      return jsonResult(200, { success: true, data } satisfies ApplicationActionResult);
    },
    {
      mapError: (error) => mapTrainingApplicationError(error),
      whenFailed: { success: false, error: 'تعذّر تحديث الطلب.' },
    }
  );
}

export async function listTrainingApplications(
  _identity: AdminIdentity,
  page: number,
  pageSize: number,
  status?: string | null,
  search?: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const result = await createDefaultTrainingApplicationService().list(
        parseAdminListQuery(page, pageSize, status, search, isApplicationStatus)
      );
      return jsonResult(200, result);
    },
    { whenFailed: { success: false, error: 'تعذر تحميل الطلبات.' } }
  );
}

export async function updateTrainingApplication(
  _identity: AdminIdentity,
  id: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = TrainingApplicationUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقق من الحقول المدخلة.',
          fieldErrors: zodFieldErrors(parsed.error),
        } satisfies ApplicationActionResult);
      }

      const data = await createDefaultTrainingApplicationService().update(id, parsed.data);
      return jsonResult(200, { success: true, data } satisfies ApplicationActionResult);
    },
    {
      mapError: mapTrainingApplicationError,
      whenFailed: { success: false, error: 'تعذّر تحديث الطلب.' },
    }
  );
}

/**
 * Enrolls an application into a cohort, claiming a seat. An explicit action, not
 * a status flip: the seat is scarce and must not be consumed by a dropdown write.
 */
export async function enrollTrainingApplication(
  _identity: AdminIdentity,
  id: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = TrainingApplicationEnrollSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقق من الحقول المدخلة.',
          fieldErrors: zodFieldErrors(parsed.error),
        } satisfies ApplicationActionResult);
      }

      const data = await createDefaultTrainingApplicationService().enroll(
        id,
        parsed.data.cohort_id
      );
      return jsonResult(200, { success: true, data } satisfies ApplicationActionResult);
    },
    {
      mapError: mapTrainingApplicationError,
      whenFailed: { success: false, error: 'تعذّر تسجيل الطَّلب.' },
    }
  );
}

/** Releases a seat: moves the application out of `enrolled` and frees capacity. */
export async function releaseTrainingApplication(
  _identity: AdminIdentity,
  id: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = TrainingApplicationReleaseSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقق من الحقول المدخلة.',
          fieldErrors: zodFieldErrors(parsed.error),
        } satisfies ApplicationActionResult);
      }

      const data = await createDefaultTrainingApplicationService().release(
        id,
        parsed.data.status,
        parsed.data.notes ?? null
      );
      return jsonResult(200, { success: true, data } satisfies ApplicationActionResult);
    },
    {
      mapError: mapTrainingApplicationError,
      whenFailed: { success: false, error: 'تعذّر تحرير المقعد.' },
    }
  );
}
