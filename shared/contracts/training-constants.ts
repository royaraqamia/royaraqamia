/** The training contract's values, apart from its schemas. */

import type {
  TrainingApplicationStatus,
  TrainingCohort,
  TrainingCohortStatus,
  TrainingCourse,
} from './training';

export const COURSE_SLUGS = ['build-digital-products'] as const;

export const TRAINING_COURSE: TrainingCourse = {
  slug: 'build-digital-products',
  title: 'تطوير وإدارة المنتجات الرَّقميَّة',
  description:
    'حوِّل فكرتك إلى تطبيق جاهز للإطلاق والبيع!\n' +
    '\n' +
    'برنامج تدريبي متكامل يُرافقك خطوة بخطوة عبر جميع مراحل بناء المنتج: من اكتساب الرُّؤية التَّحليليَّة (Business) والفِكر التَّصميمي (UX)، إلى التَّنفيذ البرمجي بالـ AI (كـ Engineer) باستخدام أحدث الأدوات مثل الـ AI Skills والـ MCPs، وختامًا بقواعد التَّسويق الأساسيَّة لضمان الانتشار.\n' +
    'اختصِر سنوات من التَّجربة وعشرات الدَّورات في مسار عملي ومُوجَز يُواكب متطلَّبات العصر.\n' +
    '\n' +
    'التَّدريب Online.\n' +
    'شروط الانضمام: توفُّر الإنترنت واللابتوب وخلفيَّة تقنيَّة.',
  trainer: 'م. أيْهَم العَلي',
  duration: '27 ساعة',
  sessions: '18 جلسة',
  priceUsd: 50,
  isOpen: true,
};

// ------------------------------------------------------------
// Enums & labels
// ------------------------------------------------------------

export const TRAINING_APPLICATION_STATUSES = ['new', 'contacted', 'enrolled', 'rejected'] as const;

export const TRAINING_APPLICATION_STATUS_LABELS: Record<TrainingApplicationStatus, string> = {
  new: 'جديد',
  contacted: 'تمّ التواصل',
  enrolled: 'مُسجَّل',
  rejected: 'مرفوض',
};

/** Reference codes are quoted in the WhatsApp handoff — `TRN-2026-A7K2M9QX`. */
export const TRAINING_REFERENCE_CODE_REGEX = /^TRN-\d{4}-[A-Z0-9]{8}$/;

// ------------------------------------------------------------
// Cohorts
//
// A dated intake: a fixed start date and a fixed number of seats. Seats are the
// only scarce resource in the training offering. Applying to a Cohort reserves
// nothing; an operator enrolls an Application into it, claiming a seat
// (ADR-0008).
// ------------------------------------------------------------

export const TRAINING_COHORT_STATUSES = ['open', 'closed'] as const;

export const TRAINING_COHORT_STATUS_LABELS: Record<TrainingCohortStatus, string> = {
  open: 'مفتوحة',
  closed: 'مُغلَقة',
};

/** The default seat count for a new Cohort, and the ceiling the form enforces. */
export const TRAINING_COHORT_DEFAULT_CAPACITY = 10;

export const TRAINING_COHORT_CAPACITY_MAX = 100;

/** Bound for the operator-facing Cohort label, e.g. "الدُّفعة الثَّانية — نوفمبر". */
export const TRAINING_COHORT_LABEL_MAX = 120;

export const TRAINING_COHORT_NOTES_MAX = 2000;

/** Seats still available in a Cohort. Never negative, even if a counter drifts. */
export function trainingCohortSeatsLeft(cohort: Pick<TrainingCohort, 'capacity' | 'seats_taken'>) {
  return Math.max(cohort.capacity - cohort.seats_taken, 0);
}

/**
 * Statuses an application may be moved to through the plain update path.
 *
 * `enrolled` is deliberately absent: enrolling claims a scarce seat, so it must
 * go through the capacity-guarded `enroll` RPC, never a status write (ADR-0008).
 * Leaving `enrolled` is likewise the `release` path, which gives the seat back.
 */
export const TRAINING_MANUAL_STATUSES = ['new', 'contacted', 'rejected'] as const;

/** Targets an enrolled Application can be released to (it can never go back to `enrolled`). */
export const TRAINING_RELEASE_TARGET_STATUSES = ['new', 'contacted', 'rejected'] as const;
