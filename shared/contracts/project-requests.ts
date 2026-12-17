import { z } from 'zod';
import { whatsappPhoneRegex } from './phone';

import {
  PROJECT_REQUEST_BUDGET_RANGES,
  PROJECT_REQUEST_DESCRIPTION_MAX,
  PROJECT_REQUEST_DESCRIPTION_MIN,
  PROJECT_REQUEST_STATUSES,
  PROJECT_REQUEST_TIMELINES,
  PROJECT_REQUEST_TYPES,
} from './project-requests-constants';
export * from './project-requests-constants';
// ------------------------------------------------------------
// Client Work — Project Request
//
// A prospective Client asks royaraqamia to build something and receives a
// Reference Code to quote. These are leads, not reservations: no account, no
// seat, nothing paid on the site (ADR-0005, ADR-0006). "Project" here means
// client work only — the showcase's items are Portfolio Items.
//
// A Project Request is an independent intake flow, not a CRM: the Client exists
// only as the contact fields on the lead, and there is no Client or Project
// table (ADR-0005).
// ------------------------------------------------------------

export type ProjectRequestType = (typeof PROJECT_REQUEST_TYPES)[number];

export type ProjectRequestBudgetRange = (typeof PROJECT_REQUEST_BUDGET_RANGES)[number];

export type ProjectRequestTimeline = (typeof PROJECT_REQUEST_TIMELINES)[number];

export type ProjectRequestStatus = (typeof PROJECT_REQUEST_STATUSES)[number];

export interface ProjectRequest {
  id: string;
  full_name: string;
  phone_whatsapp: string;
  email: string | null;
  /** Constrained by the table's check constraint. */
  project_type: ProjectRequestType;
  description: string;
  /**
   * Chosen from a fixed set, but the column is unconstrained text, so the type
   * stays honest about what a row can actually hold.
   */
  budget_range: string | null;
  timeline: string | null;
  existing_url: string | null;
  reference_code: string;
  status: ProjectRequestStatus;
  notes: string | null;
  /** Opportunistic attribution; NULL for the anonymous visitor, which is the norm. */
  user_id: string | null;
  created_at: string;
  updated_at: string;
  /** Last submitter edit; NULL until the visitor corrects their request. */
  edited_at: string | null;
}

// ------------------------------------------------------------
// Validation schema
// ------------------------------------------------------------

export const ProjectRequestSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(2, 'الاسم يجب أن يكون حرفين على الأقل')
    .max(120, 'الاسم طويل جدًّا'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  email: z
    .string()
    .trim()
    .max(200, 'البريد الإلكتروني طويل جدًّا')
    .optional()
    .refine((value) => !value || z.email().safeParse(value).success, 'البريد الإلكتروني غير صحيح'),
  project_type: z.enum(PROJECT_REQUEST_TYPES, 'نوع المشروع غير صحيح'),
  description: z
    .string()
    .trim()
    .min(
      PROJECT_REQUEST_DESCRIPTION_MIN,
      `اشرح المشروع بما لا يقل عن ${PROJECT_REQUEST_DESCRIPTION_MIN} حرفًا`
    )
    .max(
      PROJECT_REQUEST_DESCRIPTION_MAX,
      `الوصف طويل جدًّا (${PROJECT_REQUEST_DESCRIPTION_MAX.toLocaleString('en-US')} حرف كحد أقصى)`
    ),
  budget_range: z.enum(PROJECT_REQUEST_BUDGET_RANGES, 'الميزانيَّة غير صحيحة').optional(),
  timeline: z.enum(PROJECT_REQUEST_TIMELINES, 'المدَّة غير صحيحة').optional(),
  existing_url: z
    .string()
    .trim()
    .max(500, 'الرَّابط طويل جدًّا')
    .optional()
    .refine((value) => !value || z.url().safeParse(value).success, 'رابط غير صحيح'),
  /**
   * Client-minted idempotency key for an Outbox replay (ADR-0029, ticket #169).
   * Absent on the plain online path; present when the form queued the submit
   * offline, so a replayed POST returns the row it already created.
   */
  client_id: z.string().uuid('مُعرَّف الطَّلب غير صحيح').optional(),
});

export type ProjectRequestInput = z.infer<typeof ProjectRequestSchema>;

// ------------------------------------------------------------
// Submitter edit
// ------------------------------------------------------------

/**
 * What a signed-in submitter may change on their own request: exactly the fields
 * they filled in. The Reference Code, `status`, Admin `notes` and attribution
 * are never accepted here, so an edit cannot forge a quote state or re-point a
 * request at another account. It is the submit schema verbatim, kept under its
 * own name so the two can diverge without a silent behaviour change.
 */
export const ProjectRequestEditSchema = ProjectRequestSchema;

export type ProjectRequestEditInput = z.infer<typeof ProjectRequestEditSchema>;

// ------------------------------------------------------------
// Admin transition
// ------------------------------------------------------------

/**
 * What an Admin may change on a request: the sales state and the follow-up
 * notes. The visitor's own answers are never editable — a request is a record
 * of what was submitted, and the notes column is where the Admin's context
 * goes (who called, what was quoted). `notes: null` clears them.
 */
export const ProjectRequestUpdateSchema = z.object({
  status: z.enum(PROJECT_REQUEST_STATUSES, 'حالة غير معروفة'),
  notes: z.string().trim().max(2000, 'الملاحظات طويلة جدًّا').optional().nullable(),
});

export type ProjectRequestUpdateInput = z.infer<typeof ProjectRequestUpdateSchema>;
