import * as Sentry from '@sentry/nextjs';
import { normalizePage, normalizePageSize } from '@/backend/controllers/admin-list';
import {
  BookingActionSchema,
  ConsultationSettingsSchema,
  CreateBookingSchema,
  PackageUpsertSchema,
  SlotCreateSchema,
  UpdateBookingSchema,
  toBookingErrorMessage,
  type ConsultationBookingStatus,
  type ConsultationBooking,
} from '@/shared/contracts/consultation';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import { mapHandlerError, type SessionIdentity } from '@/backend/transport/authenticated-handler';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { planRefusalResult } from '@/backend/middleware/http';
import {
  createAdminConsultationService,
  createPublicConsultationService,
} from '@/backend/config/consultation';
import {
  loadActiveConsultationPackages,
  loadConsultationSettings,
} from '@/backend/loaders/consultation';
import { CONSULTATION_TAGS } from '@/backend/shared/consultation-cache-tags';
import { zodFieldErrors } from '@/backend/shared/zod-field-errors';
import {
  ConsultationBookingNotFoundError,
  ConsultationBookingNotReschedulableError,
  ConsultationRateLimitError,
  ConsultationValidationError,
  PackageInUseError,
  SlotReservedError,
  SlotTakenError,
} from '@/backend/services/consultation/consultation-service';

// ------------------------------------------------------------
// Rate ceilings installed by the route descriptors (#2470)
// ------------------------------------------------------------

const BOOKING_IP_LIMIT = 5;
const BOOKING_WINDOW_MS = 10 * 60_000;
const EDIT_LIMIT = 20;
const EDIT_WINDOW_MS = 10 * 60_000;
const BOOKING_RATE_LIMIT_MESSAGE = 'تم تجاوز الحد المسموح من الطلبات. الرجاء المحاولة بعد قليل.';

/** The public booking form's per-IP ceiling. */
export function consultationBookingRateLimitPolicy(ip: string): RateLimitPolicy {
  return {
    key: `consultation-booking:${ip}`,
    limit: BOOKING_IP_LIMIT,
    windowMs: BOOKING_WINDOW_MS,
    message: BOOKING_RATE_LIMIT_MESSAGE,
    failClosed: true,
  };
}

/** A signed-in booker's own edit ceiling. */
export function consultationBookingEditRateLimitPolicy(userId: string): RateLimitPolicy {
  return {
    key: `consultation-edit:${userId}`,
    limit: EDIT_LIMIT,
    windowMs: EDIT_WINDOW_MS,
    message: BOOKING_RATE_LIMIT_MESSAGE,
    failClosed: true,
  };
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

function bookingErrorResponse(error: unknown): HttpResult | null {
  if (error instanceof ConsultationValidationError) {
    return jsonResult(400, { success: false, error: toBookingErrorMessage(error.message) });
  }
  if (error instanceof SlotTakenError) {
    return jsonResult(409, { success: false, error: toBookingErrorMessage(error.message) });
  }
  if (error instanceof PackageInUseError) {
    return jsonResult(409, {
      success: false,
      error: 'لا يمكن حذف باقة مرتبطة بحجوزات سابقة. عطِّلها بدلًا من حذفها.',
    });
  }
  if (error instanceof SlotReservedError) {
    return jsonResult(409, {
      success: false,
      error: 'لا يمكن حذف موعد محجوز حاليًا.',
    });
  }
  return null;
}

// ------------------------------------------------------------
// Public endpoints (anonymous bookers; no account, no payment)
// ------------------------------------------------------------

export async function listConsultationPackages(): Promise<HttpResult> {
  const packages = await loadActiveConsultationPackages();
  return jsonResult(
    200,
    { packages },
    {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    }
  );
}

export async function listAvailableSlots(): Promise<HttpResult> {
  try {
    const slots = await createPublicConsultationService().getAvailableSlots();
    return jsonResult(200, { slots });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(200, { slots: [] });
  }
}

/**
 * Public and unauthenticated by design, exactly like a training application:
 * a consultation booking takes no payment and must not put a signup wall in
 * front of the visitor. Protected by a per-IP rate limit, and attributed to a
 * signed-in visitor opportunistically when a session happens to exist.
 */
export async function createBooking(body: unknown, ip: string): Promise<HttpResult> {
  const parsed = CreateBookingSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResult(400, {
      success: false,
      error: 'تحقق من الحقول المدخلة.',
      fieldErrors: zodFieldErrors(parsed.error),
    });
  }

  try {
    const { user } = await getOptionalUser();
    const booking = await createPublicConsultationService().createBooking(parsed.data, {
      ip,
      userId: user?.id ?? null,
      rateLimitChecked: true,
    });
    return jsonResult(200, {
      success: true,
      bookingId: booking.id,
      referenceCode: booking.referenceCode,
    });
  } catch (error) {
    const refusal = planRefusalResult(error);
    if (refusal) return refusal;
    Sentry.captureException(error);
    const mapped = bookingErrorResponse(error);
    if (mapped) return mapped;
    if (error instanceof ConsultationRateLimitError) {
      return jsonResult(429, { success: false, error: error.message });
    }
    return jsonResult(500, { success: false, error: 'تعذر إنشاء الحجز.' });
  }
}

interface MyBookingsResult {
  success: boolean;
  data?: ConsultationBooking[];
  error?: string;
}

interface MyBookingResult {
  success: boolean;
  data?: ConsultationBooking;
  error?: string;
  fieldErrors?: Record<string, string>;
}

/** The signed-in booker's own consultations, for the account submissions page. */
export async function listMyConsultationBookings(identity: SessionIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const data = await createPublicConsultationService().listMyBookings(identity.userId);
      return jsonResult(200, { success: true, data } satisfies MyBookingsResult);
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل حجوزاتك.' } }
  );
}

/** Edits one booking the booker owns; a guessed id yields the same `404`. */
export async function updateMyConsultationBooking(
  identity: SessionIdentity,
  id: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const { userId } = identity;
      const parsed = UpdateBookingSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'تحقق من الحقول المدخلة.',
          fieldErrors: zodFieldErrors(parsed.error),
        } satisfies MyBookingResult);
      }

      const data = await createPublicConsultationService().updateMyBooking(
        userId,
        id,
        parsed.data,
        { rateLimitChecked: true }
      );
      return jsonResult(200, { success: true, data } satisfies MyBookingResult);
    },
    {
      mapError: (error) => {
        if (error instanceof ConsultationBookingNotFoundError) {
          return jsonResult(404, {
            success: false,
            error: error.message,
          } satisfies MyBookingResult);
        }
        if (error instanceof ConsultationBookingNotReschedulableError) {
          return jsonResult(409, {
            success: false,
            error: 'لا يمكن تعديل مواعيد هذا الحجز في حالته الحاليَّة.',
          } satisfies MyBookingResult);
        }
        const mapped = bookingErrorResponse(error);
        if (mapped) return mapped;
        if (error instanceof ConsultationRateLimitError) {
          return jsonResult(429, {
            success: false,
            error: error.message,
          } satisfies MyBookingResult);
        }
        return null;
      },
      whenFailed: { success: false, error: 'تعذّر تحديث الحجز.' },
    }
  );
}

export async function getConsultationSettings(): Promise<HttpResult> {
  const settings = await loadConsultationSettings();
  // No browser/CDN cache: the admin settings form reads this same endpoint
  // and must not see stale values right after saving.
  return jsonResult(200, { settings });
}

// ------------------------------------------------------------
// Admin endpoints
// ------------------------------------------------------------

const BOOKING_STATUSES = new Set(['pending', 'confirmed', 'rejected', 'cancelled']);

/** The bookings list pages at 50, unlike the 20 every other Admin list defaults to. */
const BOOKINGS_PAGE_SIZE = 50;

export async function adminListBookings(
  _identity: AdminIdentity,
  page: number,
  pageSize: number,
  status?: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const validStatus =
        status && BOOKING_STATUSES.has(status) ? (status as ConsultationBookingStatus) : undefined;
      const result = await createAdminConsultationService().adminListBookings(
        normalizePage(page),
        // An unusable size reads as "not supplied", and this list's default is 50.
        pageSize > 0 ? normalizePageSize(pageSize) : BOOKINGS_PAGE_SIZE,
        validStatus
      );
      return jsonResult(200, result);
    },
    { whenFailed: { success: false, error: 'تعذر تحميل الحجوزات.' } }
  );
}

export async function adminBookingAction(
  _identity: AdminIdentity,
  bookingId: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = BookingActionSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'إجراء غير معروف.' });
      }

      const service = createAdminConsultationService();
      if (parsed.data.action === 'confirm') {
        await service.adminConfirmBooking(bookingId);
      } else {
        await service.adminRejectBooking(bookingId, parsed.data.rejected_reason);
      }
      return jsonResult(200, { success: true });
    },
    { whenFailed: { success: false, error: 'تعذر تنفيذ الإجراء على الحجز.' } }
  );
}

export async function adminListSlots(
  _identity: AdminIdentity,
  from?: string | null
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const slots = await createAdminConsultationService().adminListSlots(from ?? undefined);
      return jsonResult(200, { slots });
    },
    { whenFailed: { success: false, error: 'تعذر تحميل المواعيد.' } }
  );
}

export async function adminCreateSlot(
  _identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = SlotCreateSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'توقيت الموعد غير صحيح.',
          fieldErrors: zodFieldErrors(parsed.error),
        });
      }

      const slot = await createAdminConsultationService().adminCreateSlot(parsed.data);
      return jsonResult(200, { success: true, slot });
    },
    {
      mapError: bookingErrorResponse,
      whenFailed: { success: false, error: 'تعذر إضافة الموعد.' },
    }
  );
}

export async function adminDeleteSlot(
  _identity: AdminIdentity,
  slotId: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      await createAdminConsultationService().adminDeleteSlot(slotId);
      return jsonResult(200, { success: true });
    },
    {
      mapError: bookingErrorResponse,
      whenFailed: { success: false, error: 'تعذر حذف الموعد.' },
    }
  );
}

export async function adminListPackages(_identity: AdminIdentity): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const packages = await createAdminConsultationService().adminListPackages();
      return jsonResult(200, { packages });
    },
    { whenFailed: { success: false, error: 'تعذر تحميل الباقات.' } }
  );
}

export async function adminCreatePackage(
  _identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = PackageUpsertSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'بيانات الباقة غير مكتملة.',
          fieldErrors: zodFieldErrors(parsed.error),
        });
      }

      const pkg = await createAdminConsultationService().adminCreatePackage(parsed.data);
      return jsonResult(
        200,
        { success: true, package: pkg },
        { tags: [CONSULTATION_TAGS.packages] }
      );
    },
    { whenFailed: { success: false, error: 'تعذر إنشاء الباقة.' } }
  );
}

export async function adminUpdatePackage(
  _identity: AdminIdentity,
  packageId: string,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = PackageUpsertSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(400, {
          success: false,
          error: 'بيانات الباقة غير مكتملة.',
          fieldErrors: zodFieldErrors(parsed.error),
        });
      }

      const pkg = await createAdminConsultationService().adminUpdatePackage(packageId, parsed.data);
      return jsonResult(
        200,
        { success: true, package: pkg },
        { tags: [CONSULTATION_TAGS.packages] }
      );
    },
    { whenFailed: { success: false, error: 'تعذر تحديث الباقة.' } }
  );
}

export async function adminDeletePackage(
  _identity: AdminIdentity,
  packageId: string
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      await createAdminConsultationService().adminDeletePackage(packageId);
      return jsonResult(200, { success: true }, { tags: [CONSULTATION_TAGS.packages] });
    },
    {
      mapError: bookingErrorResponse,
      whenFailed: { success: false, error: 'تعذر حذف الباقة.' },
    }
  );
}

export async function adminSaveSettings(
  _identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = ConsultationSettingsSchema.partial().safeParse(body);
      if (!parsed.success || Object.keys(parsed.data).length === 0) {
        return jsonResult(400, {
          success: false,
          error: 'لا توجد قيم صالحة للحفظ.',
          fieldErrors: parsed.success ? undefined : zodFieldErrors(parsed.error),
        });
      }

      await createAdminConsultationService().saveSettings(parsed.data);
      return jsonResult(200, { success: true }, { tags: [CONSULTATION_TAGS.settings] });
    },
    { whenFailed: { success: false, error: 'تعذر حفظ الإعدادات.' } }
  );
}
