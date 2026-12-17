import { z } from 'zod';
import { whatsappPhoneRegex } from './phone';

import {
  COURSE_SLUGS,
  TRAINING_APPLICATION_STATUSES,
  TRAINING_COHORT_CAPACITY_MAX,
  TRAINING_COHORT_LABEL_MAX,
  TRAINING_COHORT_STATUSES,
  TRAINING_MANUAL_STATUSES,
  TRAINING_RELEASE_TARGET_STATUSES,
} from './training-constants';
export * from './training-constants';
// ------------------------------------------------------------
// The training programme
//
// One course, one offering. Both the homepage card (frontend/ui/TrainingCourses.tsx)
// and the application page read from here so the title, price and duration cannot
// drift apart. `course_slug` is stored on every application, so promoting this to a
// `courses` table later is additive — the slug is the stable key, not a foreign key.
// ------------------------------------------------------------

export type CourseSlug = (typeof COURSE_SLUGS)[number];

export interface TrainingCourse {
  slug: CourseSlug;
  title: string;
  description: string;
  trainer: string;
  duration: string;
  sessions: string;
  /** The advertised fee in USD; the subscriber price is derived from it. */
  priceUsd: number;
  /** Whether applications are currently being accepted. */
  isOpen: boolean;
}

export type TrainingApplicationStatus = (typeof TRAINING_APPLICATION_STATUSES)[number];

export type TrainingCohortStatus = (typeof TRAINING_COHORT_STATUSES)[number];

export interface TrainingCohort {
  id: string;
  course_slug: string;
  label: string;
  starts_at: string;
  capacity: number;
  seats_taken: number;
  status: TrainingCohortStatus;
  created_at: string;
  updated_at: string;
}

/**
 * The open-cohort list `GET /api/training/cohorts` answers. The response is a
 * contract because the app's apply form picks a cohort from it (#929) — the
 * shape the site's `getOpenTrainingCohorts` reads, emitted to Kotlin from here
 * rather than retyped in the app.
 */
export const TrainingCohortSchema = z.object({
  id: z.string(),
  course_slug: z.string(),
  label: z.string(),
  starts_at: z.string(),
  capacity: z.number().int(),
  seats_taken: z.number().int(),
  status: z.enum(TRAINING_COHORT_STATUSES),
  created_at: z.string(),
  updated_at: z.string(),
});

export const TrainingCohortsResponseSchema = z.object({
  cohorts: z.array(TrainingCohortSchema),
});

export const TrainingCohortCreateSchema = z.object({
  course_slug: z.enum(COURSE_SLUGS, 'الدورة المطلوبة غير متوفِّرة'),
  label: z
    .string()
    .trim()
    .min(2, 'العنوان يجب أن يكون حرفين على الأقل')
    .max(TRAINING_COHORT_LABEL_MAX, 'العنوان طويل جدًّا'),
  starts_at: z.string().trim().min(1, 'تاريخ البدء مطلوب'),
  capacity: z.coerce
    .number()
    .int('عدد المقاعد يجب أن يكون رقمًا صحيحًا')
    .min(1, 'عدد المقاعد يجب أن يكون مقعدًا واحدًا على الأقل')
    .max(TRAINING_COHORT_CAPACITY_MAX, 'عدد المقاعد كبير جدًّا'),
  status: z.enum(TRAINING_COHORT_STATUSES).optional().default('open'),
});

export type TrainingCohortCreateInput = z.infer<typeof TrainingCohortCreateSchema>;

export const TrainingCohortUpdateSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2, 'العنوان يجب أن يكون حرفين على الأقل')
    .max(TRAINING_COHORT_LABEL_MAX, 'العنوان طويل جدًّا')
    .optional(),
  starts_at: z.string().trim().min(1, 'تاريخ البدء مطلوب').optional(),
  capacity: z.coerce
    .number()
    .int('عدد المقاعد يجب أن يكون رقمًا صحيحًا')
    .min(1, 'عدد المقاعد يجب أن يكون مقعدًا واحدًا على الأقل')
    .max(TRAINING_COHORT_CAPACITY_MAX, 'عدد المقاعد كبير جدًّا')
    .optional(),
  status: z.enum(TRAINING_COHORT_STATUSES, 'حالة غير معروفة').optional(),
});

export type TrainingCohortUpdateInput = z.infer<typeof TrainingCohortUpdateSchema>;

// ------------------------------------------------------------
// Entity
// ------------------------------------------------------------

export interface TrainingApplication {
  id: string;
  course_slug: string;
  full_name: string;
  phone_whatsapp: string;
  goal: string | null;
  reference_code: string;
  status: TrainingApplicationStatus;
  /** The Cohort holding this Application's seat; null until enrolled. */
  cohort_id: string | null;
  notes: string | null;
  user_id: string | null;
  created_at: string;
  updated_at: string;
  /** Last submitter edit; NULL until the applicant corrects their application. */
  edited_at: string | null;
}

// ------------------------------------------------------------
// Validation schemas
// ------------------------------------------------------------

export const TrainingApplicationSchema = z.object({
  course_slug: z.enum(COURSE_SLUGS, 'الدورة المطلوبة غير متوفِّرة'),
  full_name: z
    .string()
    .trim()
    .min(2, 'الاسم يجب أن يكون حرفين على الأقل')
    .max(120, 'الاسم طويل جدًّا'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  goal: z.string().trim().max(1000, 'النصّ طويل جدًّا (1,000 حرف كحد أقصى)').optional(),
  /**
   * The Cohort the applicant wants. Required: the apply form must not let a
   * student advance without choosing one, even when no Cohort is open yet.
   */
  cohort_id: z
    .string('الرَّجاء اختيار الدُّفعة')
    .min(1, 'الرَّجاء اختيار الدُّفعة')
    .uuid('الدُّفعة المختارة غير صحيحة'),
  /**
   * Client-minted idempotency key for an Outbox replay (ADR-0029, ticket #169).
   * Absent on the plain online path; present when the form queued the submit
   * offline, so a replayed POST returns the row it already created.
   */
  client_id: z.string().uuid('مُعرَّف الطَّلب غير صحيح').optional(),
});

export type TrainingApplicationInput = z.infer<typeof TrainingApplicationSchema>;

/**
 * What a signed-in applicant may change on their own application. `cohort_id`
 * is accepted only while the application holds no seat: once enrolled, the
 * cohort is a claimed reservation and a change must go through release-then-
 * enroll (ADR-0008), which the service enforces. The status, notes, reference
 * code and attribution are never accepted here.
 */
export const TrainingApplicationEditSchema = TrainingApplicationSchema;

export type TrainingApplicationEditInput = z.infer<typeof TrainingApplicationEditSchema>;

export type TrainingManualStatus = (typeof TRAINING_MANUAL_STATUSES)[number];

export const TrainingApplicationUpdateSchema = z.object({
  status: z.enum(TRAINING_MANUAL_STATUSES, 'حالة غير معروفة'),
  notes: z.string().trim().max(2000, 'الملاحظات طويلة جدًّا').optional().nullable(),
});

export type TrainingApplicationUpdateInput = z.infer<typeof TrainingApplicationUpdateSchema>;

export type TrainingReleaseTargetStatus = (typeof TRAINING_RELEASE_TARGET_STATUSES)[number];

export const TrainingApplicationEnrollSchema = z.object({
  cohort_id: z.string().uuid('الدُّفعة غير صحيحة'),
});

export type TrainingApplicationEnrollInput = z.infer<typeof TrainingApplicationEnrollSchema>;

export const TrainingApplicationReleaseSchema = z.object({
  status: z.enum(TRAINING_RELEASE_TARGET_STATUSES, 'حالة غير معروفة'),
  notes: z.string().trim().max(2000, 'الملاحظات طويلة جدًّا').optional().nullable(),
});

export type TrainingApplicationReleaseInput = z.infer<typeof TrainingApplicationReleaseSchema>;
