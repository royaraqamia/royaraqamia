import { z } from 'zod';
import { whatsappPhoneRegex } from './phone';

import {
  CONSULTATION_BOOKING_STATUSES,
  TOPIC_DESCRIPTION_MAX,
  TOPIC_DESCRIPTION_MIN,
  arabicCharCountNoun,
} from './consultation-constants';
export * from './consultation-constants';
// ------------------------------------------------------------
// Enums & primitives
// ------------------------------------------------------------

export type ConsultationBookingStatus = (typeof CONSULTATION_BOOKING_STATUSES)[number];

export const ConsultationPackageSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  price_usd: z.number(),
  duration_minutes: z.number(),
  sessions_count: z.number(),
  is_active: z.boolean(),
  sort_order: z.number(),
});

export type ConsultationPackage = z.infer<typeof ConsultationPackageSchema>;

export const AvailabilitySlotSchema = z.object({
  id: z.string(),
  starts_at: z.string(),
  ends_at: z.string(),
});

export type AvailabilitySlot = z.infer<typeof AvailabilitySlotSchema>;

export interface ConsultationBooking {
  id: string;
  reference_code: string;
  /** Opportunistic attribution; NULL for the anonymous booker, which is the norm. */
  user_id: string | null;
  package_id: string;
  package_name?: string | null;
  full_name: string;
  phone_whatsapp: string;
  email: string | null;
  topic_description: string;
  status: ConsultationBookingStatus;
  confirmed_at: string | null;
  rejected_reason: string | null;
  created_at: string;
  updated_at: string;
  /** Last submitter edit; NULL until the booker corrects their booking. */
  edited_at: string | null;
  /** Session times attached to this booking (UTC instants). */
  sessions: AvailabilitySlot[];
}

// ------------------------------------------------------------
// Validation schemas
// ------------------------------------------------------------

export const BookingContactSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(2, 'الاسم يجب أن يكون حرفين على الأقل')
    .max(120, 'الاسم طويل جدًّا'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  topic_description: z
    .string()
    .trim()
    .min(
      TOPIC_DESCRIPTION_MIN,
      `اشرح موضوع الاستشارة بما لا يقل عن ${TOPIC_DESCRIPTION_MIN} ${arabicCharCountNoun(
        TOPIC_DESCRIPTION_MIN
      )}`
    )
    .max(
      TOPIC_DESCRIPTION_MAX,
      `الوصف طويل جدًّا (${TOPIC_DESCRIPTION_MAX.toLocaleString('en-US')} ${arabicCharCountNoun(
        TOPIC_DESCRIPTION_MAX
      )} كحد أقصى)`
    ),
});

export const CreateBookingSchema = BookingContactSchema.extend({
  package_id: z.string().uuid('الباقة غير صحيحة'),
  slot_ids: z.array(z.string().uuid()).min(1, 'اختر موعدًا واحدًا على الأقل'),
});

export type CreateBookingInput = z.infer<typeof CreateBookingSchema>;

// ------------------------------------------------------------
// Public response shapes
//
// The site reads these through its own API types; the app decodes the same
// bodies through generated Kotlin, so a field the route stops returning is a
// compile error in the client that would draw it (#930).
// ------------------------------------------------------------

export const ConsultationPackagesResponseSchema = z.object({
  packages: z.array(ConsultationPackageSchema),
});

export const AvailabilitySlotsResponseSchema = z.object({
  slots: z.array(AvailabilitySlotSchema),
});

/**
 * The answer `POST /api/consultation/bookings` gives.
 *
 * A success carries the booking's id and the reference code the visitor quotes;
 * a refusal carries its own sentence. The app never queues this write, because a
 * booking reserves a scarce slot against a live conflict check (ADR-0031).
 */
export const BookingResultSchema = z.object({
  success: z.boolean(),
  bookingId: z.string().optional(),
  referenceCode: z.string().optional(),
  error: z.string().optional(),
});

export type BookingResult = z.infer<typeof BookingResultSchema>;

/**
 * A signed-in booker's edit of their own booking. It carries the same visitor
 * fields as creation — contact details and topic — but the package and slots
 * are optional: leaving them out changes only the text, while including them
 * triggers an atomic reschedule that moves the slot holds.
 *
 * `status`, `confirmed_at`, `rejected_reason`, `reference_code` and `user_id`
 * are never accepted here, so an edit cannot confirm a booking or re-point it.
 */
export const UpdateBookingSchema = BookingContactSchema.extend({
  email: z
    .string()
    .trim()
    .max(200, 'البريد الإلكتروني طويل جدًّا')
    .optional()
    .refine((value) => !value || z.email().safeParse(value).success, 'البريد الإلكتروني غير صحيح'),
  package_id: z.string().uuid('الباقة غير صحيحة').optional(),
  slot_ids: z.array(z.string().uuid()).min(1, 'اختر موعدًا واحدًا على الأقل').optional(),
});

export type UpdateBookingInput = z.infer<typeof UpdateBookingSchema>;

// Admin-facing schemas -------------------------------------------------------

export const PackageUpsertSchema = z.object({
  name: z.string().trim().min(2, 'اسم الباقة مطلوب').max(160),
  description: z.string().trim().max(1000).optional().nullable(),
  price_usd: z.coerce.number().positive('السِّعر يجب أن يكون أكبر من صفر').max(100000),
  duration_minutes: z.coerce.number().int().min(15).max(480),
  sessions_count: z.coerce.number().int().min(1).max(20).default(1),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().default(0),
});
export type PackageUpsertInput = z.infer<typeof PackageUpsertSchema>;

export const SlotCreateSchema = z
  .object({
    starts_at: z.string().datetime({ offset: true }),
    ends_at: z.string().datetime({ offset: true }),
  })
  .refine((v) => new Date(v.ends_at).getTime() > new Date(v.starts_at).getTime(), {
    message: 'وقت النِّهاية يجب أن يكون بعد وقت البداية',
    path: ['ends_at'],
  });
export type SlotCreateInput = z.infer<typeof SlotCreateSchema>;

export const BookingActionSchema = z.object({
  action: z.literal('confirm').or(z.literal('reject')),
  rejected_reason: z.string().trim().max(500).optional(),
});

export const ConsultationSettingsSchema = z.object({
  booking_whatsapp_url: z
    .string()
    .trim()
    .url('رابط واتساب غير صحيح')
    .regex(
      /^https:\/\/(wa\.me|chat\.whatsapp\.com|api\.whatsapp\.com)\//,
      'يجب أن يكون رابط واتساب صالح'
    ),
});
export type ConsultationSettings = z.infer<typeof ConsultationSettingsSchema>;

export interface BookingWhatsappMessageInput {
  referenceCode: string;
  fullName: string;
  packageName: string;
  /** Preformatted session lines, e.g. "الأحد 13 ربيع الأول 1448 هـ — 5:00 م (دمشق)". */
  sessionLines: string[];
}
