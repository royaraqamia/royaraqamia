import { randomInt } from 'crypto';
import {
  ACTIVE_BOOKING_STATUSES,
  type AvailabilitySlot,
  type ConsultationBooking,
  type ConsultationBookingStatus,
  type ConsultationPackage,
  type ConsultationSettings,
  type CreateBookingInput,
  type PackageUpsertInput,
  type SlotCreateInput,
  type UpdateBookingInput,
} from '@/shared/contracts/consultation';
import type {
  AdminAvailabilitySlot,
  BookingListResult,
  ConsultationRepositories,
  CreateBookingCommand,
} from '@/backend/repositories/consultation';
import type { RateLimitCheck } from '@/backend/clients/rate-limiter';
import { mintReferenceCode, mintWithUniqueCode } from '@/shared/reference-code';

export class ConsultationValidationError extends Error {}
export class SlotTakenError extends Error {}
export class PackageInUseError extends Error {}
export class SlotReservedError extends Error {}

export class ConsultationRateLimitError extends Error {
  constructor() {
    super('تم تجاوز الحد المسموح من الطلبات. الرجاء المحاولة بعد قليل.');
    this.name = 'ConsultationRateLimitError';
  }
}

export class ConsultationBookingNotFoundError extends Error {
  constructor() {
    super('الحجز غير موجود.');
    this.name = 'ConsultationBookingNotFoundError';
  }
}

export class ConsultationBookingNotReschedulableError extends Error {
  constructor() {
    super('BOOKING_NOT_RESCHEDULABLE');
    this.name = 'ConsultationBookingNotReschedulableError';
  }
}

/** The typed target on a destructive card did not name the booking it cancels. */
export class ConsultationBookingTargetMismatchError extends Error {
  constructor() {
    super('رمز الحجز غير مطابق.');
    this.name = 'ConsultationBookingTargetMismatchError';
  }
}

/** A booking that is already rejected or cancelled holds no slot to release. */
export class ConsultationBookingNotCancellableError extends Error {
  constructor() {
    super('لا يمكن إلغاء هذا الحجز في حالته الحالية.');
    this.name = 'ConsultationBookingNotCancellableError';
  }
}

const RPC_VALIDATION_CODES = new Set([
  'PACKAGE_NOT_FOUND',
  'SLOT_COUNT_MISMATCH',
  'SLOT_UNAVAILABLE',
]);

// Reschedules move slot holds and push an Admin notification each time, so a
// per-booker backstop keeps one account from churning the calendar.
const EDIT_LIMIT = 20;
const EDIT_WINDOW_MS = 10 * 60_000;

// 5 bookings per 10 minutes per IP, fail-closed: an anonymous booking form
// refuses a throttled request when the limiter's store is unreachable rather
// than silently losing the ceiling.
const IP_LIMIT = 5;
const WINDOW_MS = 10 * 60_000;

const CONSULTATION_REFERENCE_CODE_PREFIX = 'CONS';
const MAX_REFERENCE_CODE_ATTEMPTS = 5;

export function generateConsultationReferenceCode(): string {
  return mintReferenceCode(CONSULTATION_REFERENCE_CODE_PREFIX, (maxExclusive) =>
    randomInt(maxExclusive)
  );
}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23503'
  );
}

function errorCode(error: unknown): string {
  if (error instanceof Error) return error.message.trim();
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string'
  ) {
    return String((error as { message: string }).message).trim();
  }
  return '';
}

export interface ConsultationServiceConfig {
  nowIso: () => string;
  checkRateLimit: RateLimitCheck;
  generateReferenceCode: () => string;
  /** Fail-safe: called after the booking is committed, never allowed to throw upstream. */
  notifyAdmins?: ConsultationBookingNotifier;
  captureException?: (error: unknown, options?: { extra?: Record<string, unknown> }) => void;
}

export interface CreateBookingContext {
  ip: string;
  /** Present when a signed-in visitor books; bookings never require auth. */
  userId: string | null;
  /**
   * The HTTP route's descriptor already ran the IP ceiling before the body was
   * read (#2470); direct service callers leave this unset and keep the ceiling.
   */
  rateLimitChecked?: boolean;
}

export interface CreatedBooking {
  id: string;
  referenceCode: string;
}

/** The subset of a booking an admin notification needs, resolved at creation time. */
export interface ConsultationBookingNotification {
  id: string;
  referenceCode: string;
  fullName: string;
  packageName: string | null;
}

export interface ConsultationBookingNotifier {
  (booking: ConsultationBookingNotification): void;
}

/**
 * Bookings are anonymous and unpaid: a request holds its slots while an
 * operator reviews it. Rejecting or cancelling frees them via the DB trigger.
 */
export class ConsultationService {
  constructor(
    private readonly repositories: ConsultationRepositories,
    private readonly config: ConsultationServiceConfig
  ) {}

  // ----------------------------------------------------------
  // Public
  // ----------------------------------------------------------

  async getActivePackages(): Promise<ConsultationPackage[]> {
    return this.repositories.packages.listActive();
  }

  async getAvailableSlots(): Promise<AvailabilitySlot[]> {
    return this.repositories.slots.listAvailable(this.config.nowIso());
  }

  async getSettings(): Promise<Partial<ConsultationSettings>> {
    return this.repositories.settings.read();
  }

  /** The signed-in booker's own bookings, for the account submissions page. */
  async listMyBookings(userId: string): Promise<ConsultationBooking[]> {
    return this.repositories.bookings.listByUser(userId);
  }

  /**
   * The signed-in booker's cancellation of their own booking, which frees its
   * slot holds through the status trigger.
   *
   * The typed target is checked here rather than in the caller: `referenceCode`
   * must name this very row, so a card that names another booking cannot free
   * this one. A booking outside the reserving statuses is refused, because
   * cancelling it would answer as if a slot were released when none is held.
   */
  async cancelMyBooking(
    userId: string,
    bookingId: string,
    referenceCode: string
  ): Promise<ConsultationBooking> {
    const allowed = await this.config.checkRateLimit(
      `consultation-cancel:${userId}`,
      EDIT_LIMIT,
      EDIT_WINDOW_MS
    );
    if (!allowed) throw new ConsultationRateLimitError();

    const booking = (await this.repositories.bookings.listByUser(userId)).find(
      (row) => row.id === bookingId
    );
    if (!booking) throw new ConsultationBookingNotFoundError();

    if (
      booking.reference_code.trim().toLocaleLowerCase() !== referenceCode.trim().toLocaleLowerCase()
    ) {
      throw new ConsultationBookingTargetMismatchError();
    }

    if (!ACTIVE_BOOKING_STATUSES.includes(booking.status)) {
      throw new ConsultationBookingNotCancellableError();
    }

    const cancelled = await this.repositories.bookings.cancelOwned(bookingId, userId);
    if (!cancelled) throw new ConsultationBookingNotFoundError();

    return { ...booking, status: 'cancelled' };
  }

  /**
   * A signed-in booker's edit of their own booking. The contact/topic text may
   * always change. Moving the package or slots is a reschedule that runs in the
   * RPC (owner-checked, atomic) so the scarce holds cannot leak. A booking that
   * no longer holds its slots (rejected/cancelled) may only have its text edited.
   */
  async updateMyBooking(
    userId: string,
    bookingId: string,
    input: UpdateBookingInput,
    options: { rateLimitChecked?: boolean } = {}
  ): Promise<ConsultationBooking> {
    if (!options.rateLimitChecked) {
      const allowed = await this.config.checkRateLimit(
        `consultation-edit:${userId}`,
        EDIT_LIMIT,
        EDIT_WINDOW_MS
      );
      if (!allowed) throw new ConsultationRateLimitError();
    }

    const owns = (await this.repositories.bookings.listByUser(userId)).some(
      (booking) => booking.id === bookingId
    );
    if (!owns) throw new ConsultationBookingNotFoundError();

    // A reschedule is requested only when the caller sends both halves.
    if (input.package_id && input.slot_ids) {
      try {
        await this.repositories.bookings.reschedule(
          bookingId,
          userId,
          input.package_id,
          input.slot_ids
        );
      } catch (error) {
        throw this.mapOwnedError(error);
      }
    }

    const updated = await this.repositories.bookings.updateContactOwned(bookingId, userId, {
      full_name: input.full_name,
      phone_whatsapp: input.phone_whatsapp,
      email: input.email ? input.email.trim() : null,
      topic_description: input.topic_description,
    });
    if (!updated) throw new ConsultationBookingNotFoundError();

    this.notifyAdmins({
      id: updated.id,
      referenceCode: updated.reference_code,
      fullName: updated.full_name,
      packageName: updated.package_name ?? null,
    });
    return updated;
  }

  async createBooking(
    input: CreateBookingInput,
    context: CreateBookingContext
  ): Promise<CreatedBooking> {
    if (!context.rateLimitChecked) {
      const allowed = await this.config.checkRateLimit(
        `consultation-booking:${context.ip}`,
        IP_LIMIT,
        WINDOW_MS
      );
      if (!allowed) throw new ConsultationRateLimitError();
    }

    const pkg = await this.repositories.packages.getById(input.package_id);
    if (!pkg || !pkg.is_active) {
      throw new ConsultationValidationError('PACKAGE_NOT_FOUND');
    }
    if (input.slot_ids.length !== pkg.sessions_count) {
      throw new ConsultationValidationError('SLOT_COUNT_MISMATCH');
    }

    const command: Omit<CreateBookingCommand, 'referenceCode'> = {
      ...input,
      userId: context.userId,
      email: null,
    };

    const { code: referenceCode, result: id } = await mintWithUniqueCode({
      attempts: MAX_REFERENCE_CODE_ATTEMPTS,
      mint: () => this.config.generateReferenceCode(),
      isCollision: (error) => errorCode(error) === 'REFERENCE_TAKEN',
      onExhausted: () => new Error('REFERENCE_CODE_EXHAUSTED'),
      attempt: async (code) => {
        try {
          return await this.repositories.bookings.create({ ...command, referenceCode: code });
        } catch (error) {
          // A collision on reference_code is vanishingly rare (32^8), but the
          // column is UNIQUE — the mint retries with a fresh code rather than fail.
          if (errorCode(error) === 'REFERENCE_TAKEN') throw error;
          throw this.mapBookingError(error);
        }
      },
    });

    this.notifyAdmins({ id, referenceCode, fullName: input.full_name, packageName: pkg.name });
    return { id, referenceCode };
  }

  // ----------------------------------------------------------
  // Admin
  // ----------------------------------------------------------

  async adminListBookings(
    page: number,
    pageSize: number,
    status?: ConsultationBookingStatus
  ): Promise<BookingListResult> {
    return this.repositories.bookings.listForAdmin(page, pageSize, status);
  }

  async adminConfirmBooking(bookingId: string): Promise<void> {
    await this.repositories.bookings.confirm(bookingId);
  }

  async adminRejectBooking(bookingId: string, reason?: string): Promise<void> {
    await this.repositories.bookings.reject(bookingId, reason);
  }

  async adminListSlots(fromIso?: string): Promise<AdminAvailabilitySlot[]> {
    return this.repositories.slots.listFrom(fromIso ?? this.config.nowIso());
  }

  async adminCreateSlot(input: SlotCreateInput): Promise<AvailabilitySlot> {
    if (new Date(input.ends_at).getTime() <= new Date(input.starts_at).getTime()) {
      throw new ConsultationValidationError('SLOT_RANGE_INVALID');
    }
    return this.repositories.slots.create(input);
  }

  async adminDeleteSlot(slotId: string): Promise<void> {
    try {
      await this.repositories.slots.remove(slotId);
    } catch (error) {
      if (errorCode(error).includes('SLOT_HAS_ACTIVE_BOOKING')) {
        throw new SlotReservedError(slotId);
      }
      throw error;
    }
  }

  async adminListPackages(): Promise<ConsultationPackage[]> {
    return this.repositories.packages.listAll();
  }

  async adminCreatePackage(input: PackageUpsertInput): Promise<ConsultationPackage> {
    return this.repositories.packages.create(input);
  }

  async adminUpdatePackage(id: string, input: PackageUpsertInput): Promise<ConsultationPackage> {
    return this.repositories.packages.update(id, input);
  }

  async adminDeletePackage(id: string): Promise<void> {
    try {
      await this.repositories.packages.remove(id);
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new PackageInUseError(id);
      }
      throw error;
    }
  }

  async saveSettings(entries: Partial<ConsultationSettings>): Promise<void> {
    await this.repositories.settings.upsert(entries);
  }

  // ----------------------------------------------------------

  /**
   * The booking is already committed — a notify failure must never surface to
   * the visitor as a failed booking, so it is logged rather than rethrown.
   */
  private notifyAdmins(booking: ConsultationBookingNotification): void {
    try {
      this.config.notifyAdmins?.(booking);
    } catch (error) {
      this.config.captureException?.(error, {
        extra: { source: 'consultation.createBooking.notify', id: booking.id },
      });
    }
  }

  private mapBookingError(error: unknown): Error {
    const code = errorCode(error);
    if (code === 'SLOT_TAKEN') return new SlotTakenError(code);
    if (RPC_VALIDATION_CODES.has(code)) return new ConsultationValidationError(code);
    return error instanceof Error ? error : new Error('UNKNOWN');
  }

  /**
   * The reschedule RPC's codes, mapped the same way creation maps them, plus the
   * ownership/state codes specific to an owned edit.
   */
  private mapOwnedError(error: unknown): Error {
    const code = errorCode(error);
    if (code === 'BOOKING_NOT_FOUND') return new ConsultationBookingNotFoundError();
    if (code === 'BOOKING_NOT_RESCHEDULABLE') return new ConsultationBookingNotReschedulableError();
    return this.mapBookingError(error);
  }
}
