/** The consultation contract's values, apart from its schemas. */

import type { BookingWhatsappMessageInput, ConsultationBookingStatus } from './consultation';

export const CONSULTATION_BOOKING_STATUSES = [
  'pending',
  'confirmed',
  'rejected',
  'cancelled',
] as const;

export const CONSULTATION_BOOKING_STATUS_LABELS: Record<ConsultationBookingStatus, string> = {
  pending: 'قيد المراجعة',
  confirmed: 'مُؤكَّد',
  rejected: 'مرفوض',
  cancelled: 'مُلغَى',
};

/** Statuses that hold their slots (mirrored onto `consultation_booking_slots.is_active`). */
export const ACTIVE_BOOKING_STATUSES: readonly ConsultationBookingStatus[] = [
  'pending',
  'confirmed',
];

/** Reference codes are quoted in the WhatsApp handoff — `CONS-2026-A7K2M9QX`. */
export const CONSULTATION_REFERENCE_CODE_REGEX = /^CONS-\d{4}-[A-Z0-9]{8}$/;

/**
 * Marketing "starting from" figure for the consultation section on the static
 * homepage. The bookable packages live in the database; this mirrors the
 * seeded floor so the prerendered page can quote a price without a database
 * read at build time. Update alongside the package seed and marketing copy.
 */
export const CONSULTATION_START_PRICE_USD = 25;

// ------------------------------------------------------------
// Entities
// ------------------------------------------------------------

/**
 * Bounds for the consultation topic description.
 * Single source of truth for the Zod schema, the client-side gating, and the
 * form UI (helper hint + character counter), so the three cannot drift.
 *
 * The floor is an anti-junk guard, not a quality gate: operator triage happens
 * on the submitted text. Raised from 10 to 30 after the first real submissions
 * were keyboard mash ("هلووووووووو", "fsdfsdfsfsdfsf").
 */
export const TOPIC_DESCRIPTION_MIN = 30;

export const TOPIC_DESCRIPTION_MAX = 2000;

/**
 * Arabic counted-noun agreement ("tamyiz") for a numeral: 3–10 take the plural,
 * 11–99 the singular accusative, and round hundreds/thousands the singular.
 * Keeps generated copy grammatical when the bounds above change.
 */
export function arabicCharCountNoun(count: number): string {
  const lastTwo = count % 100;
  if (count === 2) return 'حرفان';
  if (lastTwo >= 3 && lastTwo <= 10) return 'أحرف';
  if (lastTwo >= 11 && lastTwo <= 99) return 'حرفًا';
  return 'حرف';
}

export const SETTINGS_KEYS = ['booking_whatsapp_url'] as const;

// ------------------------------------------------------------
// Error mapping (RPC exception codes → Arabic copy)
// ------------------------------------------------------------

export const BOOKING_ERROR_MESSAGES: Record<string, string> = {
  PACKAGE_NOT_FOUND: 'الباقة المطلوبة غير متوفِّرة حاليًّا.',
  SLOT_COUNT_MISMATCH: 'عدد المواعيد المُختارة لا يُطابق الباقة.',
  SLOT_UNAVAILABLE: 'أحد المواعيد المُختارة لم يعد متاحًا، اختر مواعيد أخرى.',
  SLOT_TAKEN: 'نأسف، سبقك شخص آخر إلى أحد هذه المواعيد. اختر مواعيد جديدة.',
  BOOKING_NOT_PENDING: 'لا يُمكن تنفيذ الطَّلب على هذا الحجز في حالته الحاليَّة.',
};

export function toBookingErrorMessage(code: string): string {
  return BOOKING_ERROR_MESSAGES[code] ?? 'حدث خطأ غير مُتوقَّع. الرَّجاء المحاولة مرَّة أخرى.';
}

// ------------------------------------------------------------
// WhatsApp handoff (pure; formatting done by caller)
//
// The success screen opens a chat that already carries the reference code,
// so the operator reads the right row instead of restarting the conversation.
// ------------------------------------------------------------

export function buildBookingWhatsappMessage(input: BookingWhatsappMessageInput): string {
  return [
    'السَّلام عليكم، أرغب بتأكيد طلب حجز استشارة.',
    '',
    `🧾 رقم الحجز: ${input.referenceCode}`,
    `👤 الاسم: ${input.fullName}`,
    `📦 الباقة: ${input.packageName}`,
    '',
    '🗓️ المواعيد:',
    ...input.sessionLines.map((line) => `• ${line}`),
  ].join('\n');
}
