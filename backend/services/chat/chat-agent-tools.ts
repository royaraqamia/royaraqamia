import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import type {
  ChatAgentToolsDeps,
  CodingToolsDeps,
} from '@/backend/services/chat/chat-agent-tools-deps';
import { colorFromName } from '@/backend/services/spendtrack/spendtrack-csv';
import type { McpConnection } from '@/shared/contracts/mcp-marketplace';
import type { McpConnectedApp } from '@/shared/contracts/mcp-connected-apps';
import { isAdmin as isAdminEmail } from '@/backend/shared/admin-validator';
import { MissingScopeError } from '@/backend/services/mcp/tools/guards';
// Pure configuration, not wiring: the administrator list is a deployment
// value. It chooses no implementation, so it stays an import; the rule exempts
// it by name.
import { env } from '@/backend/config/env';
import { listAthkarSets, readAthkarSet } from '@/backend/services/athkar/athkar-read';
import {
  QURAN_SEARCH_MAX_HITS,
  SURAH_VERSE_WINDOW,
  listSurahs,
  readSurah,
  readVerse,
  searchQuran,
} from '@/backend/services/quran/quran-read';
import { ATHKAR_PERIODS } from '@/shared/contracts/athkar';
import { SCAN_KIND_LABELS } from '@/shared/scan/labels';
import { applyNewsCardLimit, resolveNewsCardCap } from '@/backend/services/news/card-limit';
import { listAgencySkills, loadAgencySkill } from '@/backend/services/chat/agency-skills';
import { screenContextAnswer } from '@/backend/services/chat/turn-screen';
import type { CapabilityOwner, ToolTier } from '@/backend/services/tools/registry';
import type { ScreenContextInput } from '@/shared/contracts/screen-context';
import { toPublicCertificate } from '@/shared/contracts/certificates';
import { POST_COMMENT_MAX_LENGTH, PostSlugSchema } from '@/shared/contracts/community';
import { NOTE_BODY_MAX, normalizeNoteBody } from '@/shared/contracts/notes';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  createLinkHandler,
  deleteLinkHandler,
  getAnalyticsHandler,
  listLinksHandler,
  updateLinkHandler,
} from '@/backend/services/mcp/tools/linksnap';
import {
  deleteHabitHandler,
  getLogsHandler,
  listHabitsHandler,
  toggleLogHandler,
  updateHabitHandler,
} from '@/backend/services/mcp/tools/habitflow';
import {
  createCategoryHandler,
  deleteExpenseHandler,
  getSummaryHandler,
  listBudgetsHandler,
  listCategoriesHandler,
  listTransactionsHandler,
  setBudgetHandler,
} from '@/backend/services/mcp/tools/spendtrack';
import {
  createPostCommentHandler,
  deletePostCommentHandler,
  deletePostHandler,
  editPostCommentHandler,
  listPostCommentsHandler,
  setPostLikeHandler,
  unpublishPostHandler,
} from '@/backend/services/mcp/tools/blogpress';
import { getProfileHandler, updateProfileHandler } from '@/backend/services/mcp/tools/profile';
import type { ToolResult } from '@/backend/services/mcp/tools/tool-utils';
import type { McpUserContext } from '@/backend/services/mcp/session';
import { COURSE_SLUGS, trainingCohortSeatsLeft } from '@/shared/contracts/training';
import {
  NEWS_CATEGORIES,
  NEWS_CATEGORY_LABELS,
  NEWS_REGION_LABELS,
  type NewsCategory,
  type NewsStory,
} from '@/shared/contracts/news';
import {
  DISPLAY_CURRENCY_CODES,
  DISPLAY_CURRENCY_SET,
  RATE_BASES,
  RATE_RANGES,
  type RateBasis,
  type RatesBoard,
} from '@/shared/contracts/rates';
import { buildLookup, computeChangePct, convertAmount, type RateLookup } from '@/shared/rates';
import { AGENT_MEMORY_KINDS, MEMORY_TEXT_MAX } from '@/backend/shared/domain/agent-memory';
import {
  AGENT_REMINDER_BUDGET,
  AGENT_REMINDER_TIME_INVALID,
} from '@/backend/shared/domain/agent-task';
import {
  MEMBER_TIME_ZONE_DEFAULT,
  MemberClockSchema,
  isSupportedTimeZone,
  reminderMoment,
} from '@/shared/contracts/agent-tasks';
import { formatMemberClock, formatReminderDay } from '@/shared/contracts/reminder-copy';
import {
  PROJECT_REQUEST_TYPES,
  PROJECT_REQUEST_BUDGET_RANGES,
  PROJECT_REQUEST_TIMELINES,
} from '@/shared/contracts/project-requests';
import { ProfileBioSchema, ProfileNameSchema } from '@/shared/contracts/users';
import { whatsappPhoneRegex } from '@/shared/contracts/phone';
import {
  chatAgentToolIsAdmin,
  type ChatAgentToolKind,
  type ChatAgentToolName,
} from '@/shared/contracts/chat-agent-actions';
import { CHAT_REPORT_STATUSES, type ChatReportStatus } from '@/shared/contracts/chat-reports';
import {
  URL_EXTRACT_UNAVAILABLE,
  WEB_SEARCH_QUERY_MAX,
  WEB_SEARCH_QUERY_MIN,
  WEB_SEARCH_UNAVAILABLE,
  WebSearchError,
  type WebSearchResult,
} from '@/shared/contracts/web-search';
import { logger } from '@/backend/shared/logger';
import { sanitizeVisualSvg, svgElementIds } from '@/backend/services/chat/visual-sanitize';
import { VISUAL_UNAVAILABLE, VisualRenderSpecSchema } from '@/shared/contracts/visual';
import { CODING_GITHUB_REQUIRED, CODING_TASK_MODES } from '@/shared/contracts/coding-agent';

/**
 * The assistant's tools (ADR-0113, #818).
 *
 * Every tool is declared once here: a name, a Zod schema for its arguments, a
 * line the model reads, and a call into the product's own service. Two rules
 * are structural rather than remembered:
 *
 * - **The member is the caller.** `userId` arrives in the context from the
 *   session and is never part of a tool's arguments, so the model cannot name
 *   somebody else. Every schema is strict, so an argument object that tries is
 *   refused instead of silently stripped.
 * - **A tool above tier 0 runs only on confirmation.** It is never called from
 *   the turn; the turn only proposes it, and `confirm` is the one caller of
 *   `run`. Tier 0 is the only tier whose answer reaches the model (ADR-0180).
 */

export interface ChatAgentToolContext {
  /** The caller, injected by the server. */
  userId: string;
  /** The caller's own session client: policies apply to everything it does. */
  supabase: SupabaseClient<Database>;
  /** The caller's address, for the services that rate-limit a submission. */
  ip: string;
  /**
   * The turn's search over the apps the member connected, when there is one
   * (ADR-0155, decision 7). The matches are declared to the model for the next
   * round, so a miss in the router costs one call, not the turn.
   */
  findAppTools?: (
    query: string
  ) => Promise<Array<{ name: string; appName: string; description: string; readOnly: boolean }>>;
  /**
   * The snapshot the request carried (ADR-0181, decision 7). It is the turn's
   * own copy, not a cache: the server has no channel to the page while it
   * answers, so a newer one cannot exist, and returning another turn's would be
   * a page the member has left. Absent when the client has no eyes here.
   */
  screen?: ScreenContextInput;
  /**
   * The web, when the deployment has a search key (ADR-0206). The turn wires
   * this to a counted call; a turn with no client passes nothing, and
   * `search_web` is not declared at all.
   */
  searchWeb?: (query: string) => Promise<WebSearchResult>;
  /**
   * The reader for a link the member pasted, when the deployment has a key
   * (ADR-0214). Like search, the turn wires this to a counted call.
   */
  readUrl?: (url: string, question: string) => Promise<WebSearchResult>;
  /**
   * The product services, wired once in `backend/config/chat.ts` (#1804). A
   * tool handed out by `chatAgentTools(deps)` carries these; one looked up by
   * `chatAgentTool(name)` must be given them here by its caller.
   */
  deps?: ChatAgentToolsDeps;
}

/**
 * The member fact a first-screen question needs before it is honest (#1918).
 *
 * `habits` is a member with a habit, `quran-reading` one with a bookmark or a
 * reading position, `connected-app` one with an app connected. The registry
 * entry names the fact; the opening reads it and drops the question while it is
 * false, so a member who has never opened a product is never asked about it.
 */
export type AssistantSuggestionCondition = 'habits' | 'quran-reading' | 'connected-app';

export interface ChatAgentTool {
  name: ChatAgentToolName;
  kind: ChatAgentToolKind;
  /** Which product owns it: the coverage axis of the registry (ADR-0183). */
  product: CapabilityOwner;
  /**
   * The registry short name when the two doors froze different names: the
   * assistant's `record_expense` is the `create_expense` capability whose MCP
   * name is `royaraqamia_spendtrack_create_expense` (ADR-0183, decision 4).
   */
  capabilityName?: string;
  /** Its blast radius: 0 for a read, 1..3 for a write (ADR-0180). */
  tier: ToolTier;
  /** What the model is told the tool is for. Arabic, one line. */
  description: string;
  /**
   * The question a member may tap on the assistant's first screen. It belongs to
   * the tool rather than to a copy file: a capability removed here stops being
   * advertised here, and one added here can be advertised the day it ships
   * (#1859). Only tier 0 entries are projected — a tool the member must confirm
   * is not an opening question.
   */
  suggestedAsk?: string;
  /**
   * The member state the question needs (#1918). Absent means the question is
   * honest for every member — its answer is a real one either way (the month's
   * spend, the day's digest). Present means the projection drops it unless the
   * member holds at least one row of that capability, so the question is about
   * something they actually have.
   */
  suggestedAskWhen?: AssistantSuggestionCondition;
  /** Strict: an unknown key is a refusal, not something quietly dropped. */
  schema: z.ZodTypeAny;
  /** Runs as the member, with the member's own client. */
  run(args: unknown, context: ChatAgentToolContext): Promise<unknown>;
  /**
   * The line the member reads after confirming this write, when the card
   * cannot say it before the run. A reminder's wall-clock instant is resolved
   * in the member's zone at execution, so only the run can name it.
   */
  confirmation?(result: unknown): string | null;
  /**
   * What the server resolves before the card is drawn (#2016). A coding card
   * names the repository, the branch and the minutes cap, none of which the
   * model may invent: the turn merges this answer into the proposal's
   * arguments, and a failure leaves the card with what the model said.
   */
  describe?(
    args: Record<string, unknown>,
    context: ChatAgentToolContext
  ): Promise<Record<string, unknown>>;
  /**
   * How much of the answer reaches the model. Defaults to the service's bound;
   * a tool returning a document (a specialist's instructions) raises it.
   */
  maxResultChars?: number;
}

/**
 * The bundle a tool runs on. Turn contexts get it from
 * `chatAgentTools(deps)`; a bare `chatAgentTool(name)` lookup outside a turn
 * gets it from the caller, and forgetting it fails loudly rather than wiring
 * a product service behind the catalogue's back.
 */
function depsOf(context: ChatAgentToolContext): ChatAgentToolsDeps {
  if (!context.deps) {
    throw new Error('Assistant tools need ChatAgentToolsDeps on their context');
  }
  return context.deps;
}

const NoArgs = z.strictObject({});

const ReminderTime = MemberClockSchema;

/**
 * What a reminder request carries: the member's own sentence and one time.
 *
 * The time is named the way a person names it — a delay, or a wall clock with
 * an optional day — and the server resolves it in the member's zone. A date or
 * a UTC offset is never asked of the model: that is how a reminder lands an
 * hour off when the clocks change (ADR-0184, decision 10).
 */
const CreateReminderArgs = z
  .strictObject({
    text: z.string().trim().min(1, 'نصّ التذكير مطلوب').max(1000, 'النصّ طويل جداً'),
    /** A delay in minutes: «بعد ساعتين» is 120. */
    after_minutes: z
      .number()
      .int()
      .min(1)
      .max(7 * 24 * 60)
      .optional(),
    /** A wall clock in the member's zone, `HH:MM`. */
    at: ReminderTime.optional(),
    /** 0 is today, 1 is tomorrow. Absent means the next time `at` reads. */
    day_offset: z.number().int().min(0).max(7).optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.after_minutes === undefined) === (value.at === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'حدّد وقتاً واحداً للتذكير' });
    }
    if (value.after_minutes !== undefined && value.day_offset !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'يوم التذكير لا يُستخدم مع المدة' });
    }
  });

const PostStatusArgs = z.strictObject({
  status: z.enum(['draft', 'published', 'scheduled']).nullish(),
});

const PostSlugArgs = z.strictObject({ slug: PostSlugSchema });

const ListSpecialistsArgs = z.strictObject({
  division: z.string().trim().min(1).max(40).optional(),
});

const LoadSpecialistArgs = z.strictObject({
  id: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'معرّف المتخصص غير صالح'),
});

const CreateDraftArgs = z.strictObject({
  meta_title: z.string().trim().min(2, 'عنوان المنشور مطلوب').max(70, 'العنوان طويل جداً'),
  content: z.string().trim().min(1, 'نصّ المنشور مطلوب').max(20_000, 'النصّ طويل جداً'),
});

const EditDraftArgs = z.strictObject({
  post_id: z.string().uuid('معرِّف المنشور غير صالح'),
  content: z.string().trim().min(1, 'نصّ المنشور مطلوب').max(20_000, 'النصّ طويل جداً'),
});

const PublishDraftArgs = z.strictObject({ post_id: z.string().uuid('معرِّف المنشور غير صالح') });

// Community's remaining hands (#1433). The model never names an author: the
// like and the comment are written as context.userId by the shared handler.
const CertificateIdArgs = z.strictObject({
  id: z.string().uuid('معرِّف شهادة غير صالح'),
});

const VerifyCertificateArgs = z.strictObject({
  code: z
    .string()
    .trim()
    .regex(/^COMP-\d{4}-[A-Z0-9]{8}$/, 'رمز شهادة غير صالح'),
});

const PostIdArgs = z.strictObject({
  id: z.string().uuid('معرِّف المنشور غير صالح'),
  // The card names the post; the handler checks ownership by id.
  slug: z.string().trim().min(1).max(200).optional(),
});

const ListCommentsArgs = z.strictObject({
  slug: PostSlugSchema,
  cursor: z.string().max(200).optional(),
});

const SetLikeArgs = z.strictObject({ slug: PostSlugSchema, liked: z.boolean() });

const CommentBody = z
  .string()
  .trim()
  .min(1, 'اكتب تعليقاً أولاً.')
  .max(POST_COMMENT_MAX_LENGTH, `الحدّ الأقصى ${POST_COMMENT_MAX_LENGTH} حرفًا.`);

const CreateCommentArgs = z.strictObject({ slug: PostSlugSchema, body: CommentBody });

const EditCommentArgs = z.strictObject({ id: z.string().min(1), body: CommentBody });

const DeleteCommentArgs = z.strictObject({
  id: z.string().min(1),
  // Only the card reads this: the comment's text names the row the member deletes.
  body: CommentBody,
});

const UpdateProfileArgs = z.strictObject({
  name: ProfileNameSchema.nullable().optional(),
  bio: ProfileBioSchema.nullable().optional(),
  avatar_url: z.string().url('رابط صورة غير صالح').nullable().optional(),
});

const RecordExpenseArgs = z.strictObject({
  amount: z.number().positive('المبلغ غير صالح').max(1_000_000_000, 'المبلغ كبير جداً'),
  category: z.string().trim().min(1, 'التصنيف مطلوب').max(50, 'اسم التصنيف طويل جداً'),
  description: z.string().trim().max(200, 'الوصف طويل جداً').optional(),
  currency: z.string().trim().length(3, 'العملة ثلاثة أحرف').optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة YYYY-MM-DD')
    .optional(),
});

const EditExpenseArgs = z.strictObject({
  expense_id: z.string().uuid('معرِّف المصروف غير صالح'),
  amount: z.number().positive('المبلغ غير صالح').max(1_000_000_000, 'المبلغ كبير جداً').optional(),
  category: z.string().trim().min(1).max(50).optional(),
});

const CreateHabitArgs = z.strictObject({
  name: z.string().trim().min(1, 'اسم العادة مطلوب').max(80, 'الاسم طويل جداً'),
  frequency: z.enum(['daily', 'weekly']).optional(),
});

const HabitReminderArgs = z.strictObject({
  habit_name: z.string().trim().min(1, 'اسم العادة مطلوب').max(80, 'الاسم طويل جداً'),
  reminder_time: ReminderTime.nullable(),
});

/**
 * The rest of the two products' hands (issue #1432). The argument shapes are the
 * ones the model can name — categories by name, dates as the app writes them —
 * and every object is strict so a member id cannot be passed in from a prompt.
 */
const ISODate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة YYYY-MM-DD');
const ISODateRange = { start: ISODate.optional(), end: ISODate.optional() };
const Month = z.string().regex(/^\d{4}-\d{2}$/, 'الشهر بصيغة YYYY-MM');

const PageLimit = z.number().int().min(1).max(100);

const ListHabitsArgs = z.strictObject({ limit: PageLimit.optional() });

const GetLogsArgs = z.strictObject({ ...ISODateRange, start: ISODate, end: ISODate });

const UpdateHabitArgs = z.strictObject({
  id: z.string().trim().min(1, 'معرّف العادة مطلوب').max(80),
  name: z.string().trim().min(1).max(80).optional(),
  frequency: z.enum(['daily', 'weekly']).optional(),
  target: z.number().int().positive().nullable().optional(),
  target_period: z.enum(['week', 'month']).nullable().optional(),
  reminder_time: ReminderTime.nullable().optional(),
  archived: z.boolean().optional(),
});

const ToggleLogArgs = z.strictObject({
  habit_id: z.string().trim().min(1, 'معرّف العادة مطلوب').max(80),
  date: ISODate,
  completed: z.boolean(),
});

const DeleteHabitArgs = z.strictObject({
  id: z.string().trim().min(1, 'معرّف العادة مطلوب').max(80),
  // The card names the habit; the handler checks this against the row.
  name: z.string().trim().min(1, 'اسم العادة مطلوب').max(80),
});

const ListTransactionsArgs = z.strictObject({
  ...ISODateRange,
  search: z.string().trim().min(1).max(100).optional(),
  limit: PageLimit.optional(),
});

const MonthArgs = z.strictObject({ month: Month.optional() });

const CreateCategoryArgs = z.strictObject({
  name: z.string().trim().min(1, 'اسم التصنيف مطلوب').max(50, 'اسم التصنيف طويل جداً'),
  color_hex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'اللون بصيغة #RRGGBB')
    .optional(),
});

const SetBudgetArgs = z.strictObject({
  month: Month.optional(),
  amount: z.number().positive('المبلغ غير صالح').max(1_000_000_000, 'المبلغ كبير جداً'),
  category: z.string().trim().min(1).max(50).optional(),
});

const DeleteExpenseArgs = z.strictObject({
  expense_id: z.string().uuid('معرِّف المصروف غير صالح'),
  // The card names the expense by its description; the handler checks the row.
  name: z.string().trim().min(1, 'وصف المصروف مطلوب').max(200),
});

const BookConsultationArgs = z.strictObject({
  package_id: z.string().uuid('الباقة غير صحيحة'),
  slot_ids: z.array(z.string().uuid()).min(1, 'اختر موعداً واحداً على الأقل'),
  full_name: z.string().trim().min(2, 'الاسم مطلوب').max(120, 'الاسم طويل جداً'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  topic_description: z.string().trim().min(30, 'اشرح الموضوع').max(2_000, 'الوصف طويل جداً'),
});

const CancelConsultationArgs = z.strictObject({
  booking_id: z.string().uuid('معرِّف الحجز غير صالح'),
  // The card names the booking by the reference code the member quotes; the
  // handler checks it against the row before the slot is freed.
  name: z.string().trim().min(1, 'رمز الحجز مطلوب').max(40),
});

const ApplyTrainingArgs = z.strictObject({
  course_slug: z.enum(COURSE_SLUGS, 'الدورة غير متوفِّرة'),
  cohort_id: z.string().uuid('الدُّفعة غير صحيحة'),
  full_name: z.string().trim().min(2, 'الاسم مطلوب').max(120, 'الاسم طويل جداً'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  goal: z.string().trim().max(1_000, 'النصّ طويل جداً').optional(),
});

const ProjectRequestArgs = z.strictObject({
  full_name: z.string().trim().min(2, 'الاسم مطلوب').max(120, 'الاسم طويل جداً'),
  phone_whatsapp: z.string().trim().regex(whatsappPhoneRegex, 'رقم واتساب غير صحيح'),
  project_type: z.enum(PROJECT_REQUEST_TYPES, 'نوع المشروع غير صالح'),
  description: z.string().trim().min(20, 'اشرح المشروع').max(2_000, 'الوصف طويل جداً'),
  email: z.string().trim().email('البريد غير صالح').optional(),
  budget_range: z.enum(PROJECT_REQUEST_BUDGET_RANGES, 'الميزانية غير صالحة').optional(),
  timeline: z.enum(PROJECT_REQUEST_TIMELINES, 'المدة غير صالحة').optional(),
  existing_url: z.string().trim().url('الرابط غير صالح').optional(),
});

const ChangeNameArgs = z.strictObject({ name: ProfileNameSchema });

const LatestNewsArgs = z.strictObject({
  category: z.enum(NEWS_CATEGORIES, 'التصنيف غير صالح').optional(),
});

const NewsItemArgs = z.strictObject({
  id: z.string().trim().uuid('معرِّف الخبر غير صالح'),
});

/**
 * A three-letter currency code, as the member would say it ("الدولار" is the
 * model's job to turn into `USD`). Upper-cased here so the board's own keys
 * match, whatever the model typed.
 */
const CurrencyCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, 'رمز العملة ثلاثة أحرف لاتينية')
  .transform((value) => value.toUpperCase());

const RatePairArgs = z.strictObject({ from: CurrencyCode, to: CurrencyCode });
const RateHistoryArgs = z.strictObject({
  code: CurrencyCode,
  range: z.enum(RATE_RANGES).optional(),
  basis: z.enum(RATE_BASES).optional(),
});

/** One sura, or a window of it. A whole sura can be 286 Ayat, so the window is named. */
const SurahArgs = z.strictObject({
  surah: z.number().int().min(1).max(114),
  from: z.number().int().min(1).max(286).optional(),
  to: z.number().int().min(1).max(286).optional(),
});

/** A reference is the sura and the Ayah inside it, both 1-based. */
const VerseArgs = z.strictObject({
  surah: z.number().int().min(1).max(114),
  ayah: z.number().int().min(1).max(286),
});

const QuranSearchArgs = z.strictObject({
  query: z.string().trim().min(2, 'اكتب كلمتين على الأقل للبحث').max(100, 'البحث أطول من المسموح'),
  limit: z.number().int().min(1).max(QURAN_SEARCH_MAX_HITS).optional(),
});

const AthkarArgs = z.strictObject({ period: z.enum(ATHKAR_PERIODS) });

const ScanHistoryArgs = z.strictObject({
  limit: z.number().int().min(1).max(50).optional(),
});

/**
 * What the model may ask to save. Only the fact and its kind: the scope and its
 * key are the server's (the tool always remembers for the account), so a model
 * cannot pin a fact to a thread or a product it does not know.
 */
const RememberArgs = z.strictObject({
  text: z.string().trim().min(1, 'اكتب ما تريد أن أتذكّره').max(MEMORY_TEXT_MAX, 'النصّ طويل جداً'),
  kind: z.enum(AGENT_MEMORY_KINDS).optional(),
});

const FindAppToolsArgs = z.strictObject({
  query: z.string().trim().min(2, 'اكتب ما تبحث عنه').max(120, 'النصّ طويل جداً'),
});

/** A search query is the question's own words, never the member's details. */
const SearchWebArgs = z.strictObject({
  query: z
    .string()
    .trim()
    .min(WEB_SEARCH_QUERY_MIN, 'الاستعلام قصير جداً')
    .max(WEB_SEARCH_QUERY_MAX, 'الاستعلام طويل جداً'),
});

/** A pasted page: the public address, and the question it has to answer. */
const ReadUrlArgs = z.strictObject({
  url: z.string().trim().url('الرابط غير صالح').max(2048, 'الرابط طويل جداً'),
  question: z
    .string()
    .trim()
    .min(WEB_SEARCH_QUERY_MIN, 'السؤال قصير جداً')
    .max(WEB_SEARCH_QUERY_MAX, 'السؤال طويل جداً'),
});

/**
 * LinkSnap and Notes hands (issue #1431). Every schema is strict: the member's
 * id comes from the session, never from a model-written argument. The LinkSnap
 * arguments mirror the MCP handlers' own shapes so one call serves both doors.
 */
const LinkCode = z
  .string()
  .trim()
  .min(1, 'رمز الرابط مطلوب')
  .max(16, 'رمز الرابط طويل جداً')
  .regex(/^[A-Za-z0-9_-]+$/, 'رمز الرابط غير صالح');

const LinkUrl = z.string().trim().url('الرابط غير صالح').max(2_000, 'الرابط طويل جداً');

const ListLinksArgs = z.strictObject({
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).optional(),
});

const LinkAnalyticsArgs = z.strictObject({
  code: LinkCode,
  days: z.number().int().min(1).max(366).optional(),
});

const CreateLinkArgs = z.strictObject({
  url: LinkUrl,
  code: LinkCode.optional(),
  expires_at: z.string().datetime().optional(),
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(200).optional(),
});

const UpdateLinkArgs = z.strictObject({
  code: LinkCode,
  new_code: LinkCode.optional(),
  url: LinkUrl.optional(),
  expires_at: z.string().datetime().nullable().optional(),
  password: z.string().min(1).max(200).nullable().optional(),
});

const DeleteLinkArgs = z.strictObject({ code: LinkCode });

const NoteIdArgs = z.strictObject({
  id: z.string().uuid('معرّف الملاحظة غير صالح'),
});

const ListNotesArgs = z.strictObject({
  limit: z.number().int().min(1).max(50).optional(),
});

const NoteBody = z.string().trim().min(1, 'اكتب نصّ الملاحظة').max(NOTE_BODY_MAX, 'النصّ طويل جداً');

const CreateNoteArgs = z.strictObject({ body: NoteBody });

const UpdateNoteArgs = z.strictObject({ id: NoteIdArgs.shape.id, body: NoteBody });

const DeleteNoteArgs = z.strictObject({
  id: NoteIdArgs.shape.id,
  // The name the card shows must be the name of the row the hand will delete.
  name: z.string().trim().min(1, 'اسم الملاحظة مطلوب').max(120),
});

/**
 * The MCP store's hands address an app by the name the member reads, never by
 * an id or a credential (issue #1436). Strict, so an argument that tries to
 * carry a key or a consent code is refused rather than quietly dropped.
 */
const StoreAppArgs = z.strictObject({
  name: z.string().trim().min(1, 'اسم التطبيق مطلوب').max(200),
});

/** The name shown for a connection, the same one the apps sheet draws. */
function storeAppName(connection: McpConnection): string {
  return connection.displayName?.trim() || connection.registryName;
}

/**
 * The member's connection by its displayed name, or the reason it cannot be
 * found. Resolving from `list` rather than accepting an id from the model keeps
 * the lookup on the member's own rows; two apps with one name are refused
 * rather than picked arbitrarily, least of all on a destructive card.
 */
async function storeConnectionNamed(
  context: ChatAgentToolContext,
  name: string
): Promise<{ connection: McpConnection } | { error: string }> {
  const wanted = name.trim().toLocaleLowerCase();
  const matches = (await depsOf(context).mcp.createConnectionService().list(context.userId)).filter(
    (connection) =>
      [connection.displayName, connection.registryName]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .some((value) => value.trim().toLocaleLowerCase() === wanted)
  );
  const connection = matches[0];
  if (!connection) return { error: 'لم أجد تطبيقاً بهذا الاسم.' };
  if (matches.length > 1) {
    return { error: 'يوجد أكثر من تطبيق بهذا الاسم. استخدم الاسم المعروض في «تطبيقاتنا».' };
  }
  return { connection };
}

/**
 * The catalogue row the member means, by the name they read in the store.
 * `start` addresses a row by its stable registry name; the model and the
 * member speak in the title, so the resolution belongs here and an unknown
 * name is a refusal rather than a guessed connection.
 */
async function storeRegistryName(
  context: ChatAgentToolContext,
  name: string
): Promise<string | null> {
  const wanted = name.trim().toLocaleLowerCase();
  const page = await depsOf(context).mcp.createCatalogService().search({ q: name, cursor: null });
  const match = page.servers.find((row) =>
    [row.registryName, row.title, row.nameAr]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .some((value) => value.trim().toLocaleLowerCase() === wanted)
  );
  return match?.registryName ?? null;
}

/**
 * The inbound clients' hands (issue #1437). Like the store's, they address a
 * grant by the name the member reads, never by an id or a credential. Strict,
 * so a token, a refresh token or a client secret cannot be smuggled into a
 * revoke any more than it can be returned from a list.
 */
const InboundClientArgs = z.strictObject({
  name: z.string().trim().min(1, 'اسم العميل مطلوب').max(200),
});

/**
 * The member's own grant by its displayed name. The lookup goes through the
 * same service the apps sheet's inbound tab reads, so the tool can only name
 * a grant the member can see there. Two clients with one name are refused
 * rather than picked arbitrarily on a destructive card, and a client whose
 * registration was pruned has no name to type and cannot be revoked here.
 */
async function inboundClientNamed(
  context: ChatAgentToolContext,
  name: string
): Promise<{ app: McpConnectedApp } | { error: string }> {
  const wanted = name.trim().toLocaleLowerCase();
  const matches = (
    await depsOf(context).mcp.createConnectedAppService().list(context.userId)
  ).filter((app) =>
    typeof app.clientName === 'string'
      ? app.clientName.trim().toLocaleLowerCase() === wanted
      : false
  );
  const app = matches[0];
  if (!app) return { error: 'لم أجد عميلاً متصلاً بهذا الاسم.' };
  if (matches.length > 1) {
    return {
      error: 'يوجد أكثر من عميل متصل بهذا الاسم. استخدم الاسم المعروض في تبويب العملاء الواردين.',
    };
  }
  return { app };
}

/**
 * The Admin Console's three hands (ADR-0180, decision 10, #1435).
 *
 * `search` is the same term `GET /api/admin/users` accepts, and the decision is
 * the same one `PATCH /api/admin/chat-reports/[id]` records: the assistant reads
 * and writes exactly what the console already does, never a second way to do it.
 */
const AdminListMembersArgs = z.strictObject({
  search: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

const AdminListReportsArgs = z.strictObject({
  status: z.enum(CHAT_REPORT_STATUSES).optional(),
});

const AdminDecideReportArgs = z.strictObject({
  id: z.string().uuid('معرّف البلاغ غير صالح'),
  status: z.enum(['reviewed', 'dismissed']),
});

/**
 * The admin boundary, re-read from the session at execution (ADR-0180, decision
 * 10). The declaration filter is convenience; this is the check. A turn that
 * named an admin tool without the flag — or a member who lost the flag between
 * the proposal and its confirmation — is refused here, by `MissingScopeError`,
 * exactly as the MCP door refuses it.
 *
 * The id comparison matters because the caller's own client is what this reads:
 * a context that named a different member than the session cannot borrow the
 * session's admin flag.
 */
export async function assertAdminAtExecution(
  context: Pick<ChatAgentToolContext, 'userId' | 'supabase'>
): Promise<void> {
  const { data, error } = await context.supabase.auth.getUser();
  if (error || !data.user || data.user.id !== context.userId) {
    throw new MissingScopeError(['admin']);
  }
  if (!isAdminEmail(data.user.email ?? '', env.adminEmails)) {
    throw new MissingScopeError(['admin']);
  }
}

/** Whether this turn is an admin's own, read from the session once for the declarations. */
export async function turnIsAdmin(
  context: Pick<ChatAgentToolContext, 'userId' | 'supabase'>
): Promise<boolean> {
  try {
    await assertAdminAtExecution(context);
    return true;
  } catch {
    return false;
  }
}

/**
 * The assistant's call into an existing MCP handler. The turn is already the
 * member: the only thing the MCP door adds is a scope check, so the context
 * carries the scope this operation needs and nothing else (ADR-0183's amendment).
 * Both doors then read the same handler's `structuredContent`, which is why a
 * capability added on one door cannot quietly drift on the other (#1432).
 */
type ProductScope =
  | 'linksnap.read'
  | 'linksnap.write'
  | 'habitflow.read'
  | 'habitflow.write'
  | 'spendtrack.read'
  | 'spendtrack.write'
  | 'community.read'
  | 'community.write'
  | 'profile.read'
  | 'profile.write';

function mcpContext(context: ChatAgentToolContext, scope: ProductScope): McpUserContext {
  return {
    userId: context.userId,
    email: null,
    isAdmin: false,
    scopes: [scope],
    clientId: null,
    tokenExpiresAt: null,
    supabase: context.supabase as never,
  };
}

/** The domain value beside the markdown: never parse the handler's rendering. */
function mcpAnswer(result: ToolResult, failure: string): Record<string, unknown> {
  if (result.isError || !result.structuredContent) return { error: failure };
  return result.structuredContent;
}

function shortLinkUrl(context: ChatAgentToolContext, code: string): string {
  return `${depsOf(context).origin().replace(/\/+$/, '')}/${code}`;
}

/** The name a note is listed under: its first non-empty line, Markdown markers gone (ADR-0110). */
function noteName(body: string, max = 120): string {
  for (const line of body.split('\n')) {
    const plain = line
      .trim()
      .replace(/^#{1,6}\s*/, '')
      .trim();
    if (!plain) continue;
    return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
  }
  return '';
}

/** The Damascus calendar day, which is the day every meter in the app resets on. */
function damascusToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Damascus',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function daysAgo(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** A slug the community route already accepts, from the title the member wrote. */
function slugOf(title: string, fallbackId: string): string {
  const base = title
    .trim()
    .replace(/[^\w\u0600-\u06FF-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return base || `post-${fallbackId.slice(0, 8)}`;
}

/** The member's categories by name, which is how a model can name one. */
async function categoriesByName(context: ChatAgentToolContext): Promise<Map<string, string>> {
  const categories = await depsOf(context)
    .spendtrack.createService(context.supabase)
    .getUserCategories(context.userId);
  return new Map(categories.map((category) => [category.name.trim(), category.id]));
}

function unknownCategory(name: string, categories: Map<string, string>): { error: string } {
  const known = [...categories.keys()].join('، ');
  return { error: `لا يوجد تصنيف باسم «${name}». التصنيفات المتاحة: ${known || 'لا شيء'}` };
}

/**
 * The news digest as the page reads it for this member: the shared board
 * narrowed to the sources they kept, then cut to their plan's card allowance
 * (ADR-0093).
 *
 * The tool composes the same two steps the board route applies rather than
 * reaching for the page's loader, so nothing here can show a story the site
 * would hide. A failed preference read is the full digest, which is never
 * wrong — the same answer the loader gives (#620).
 */
async function newsBoardFor(context: ChatAgentToolContext, category?: NewsCategory) {
  const preferences = await depsOf(context)
    .news.createPreferencesServiceFor(context.supabase)
    .get(context.userId)
    .catch(() => null);

  const board = await depsOf(context)
    .news.createServiceFor(context.supabase)
    .getBoard(category ? { category } : {}, { sourceIds: preferences?.sourceIds ?? null });

  const cap = await resolveNewsCardCap(context.userId);
  return applyNewsCardLimit(board, cap, false);
}

/** One story as the model reads it: the card the page draws, and its id. */
function newsStoryCard(story: NewsStory): Record<string, unknown> {
  return {
    id: story.id,
    category: NEWS_CATEGORY_LABELS[story.category],
    headline: story.headline,
    summary: story.summary,
    why_it_matters: story.whyItMatters,
    source: story.sourceName,
  };
}

/**
 * One side of a pair, read through the converter the `/rates` page uses
 * (`shared/rates.ts`), so a rate the assistant quotes is the rate the converter
 * shows for the same two currencies.
 *
 * `change_pct` is the traded currency's own day-on-day move, which is the pair's
 * move only when the other side is the board's base. A cross pair has no daily
 * change the site shows either, so it answers null rather than a derived number.
 */
function pairQuote(
  board: RatesBoard,
  lookup: RateLookup,
  from: string,
  to: string,
  basis: RateBasis
): { rate: number; as_of: string | null; change_pct: number | null } | null {
  if (from === to) {
    return { rate: 1, as_of: board.providerQuoteDate, change_pct: 0 };
  }

  const conversion = convertAmount(lookup, from, to, 1, basis);
  if (!conversion) return null;

  const traded = board.currencies.find((currency) => currency.code === to);

  let legAsOf: string | null = null;
  if (from === board.base) {
    legAsOf = basis === 'parallel' ? (traded?.parallel?.asOf ?? null) : (traded?.asOf ?? null);
  }
  const asOf = legAsOf ?? board.providerQuoteDate;

  const changePct =
    from !== board.base
      ? null
      : basis === 'parallel'
        ? (traded?.parallel?.changePct ?? null)
        : (traded?.changePct ?? null);

  return { rate: conversion.rate, as_of: asOf, change_pct: changePct };
}

/**
 * The coding tools are control-plane hands only (ADR-0219): they start a task,
 * read its state and diffs, and carry a decision. No shell, file-write or git
 * primitive belongs in this registry — the sandboxed runner owns execution.
 *
 * A deployment without a configured GitHub App keeps every declaration and
 * refuses the call in Arabic. It neither throws into the turn nor pretends the
 * capability exists in the wiring.
 */
export const CODING_TOOLS_UNAVAILABLE = 'الوكيل البرمجي غير متاح في هذا النشر.';

function codingService(context: ChatAgentToolContext): CodingToolsDeps | null {
  // Same deps bundle `depsOf` binds; read it softly so a missing deployment
  // configuration is a refusal sentence, not a thrown error in a chat turn.
  return context.deps ? (depsOf(context).coding ?? null) : null;
}

const StartCodingTaskArgs = z.strictObject({
  workspaceId: z.string().uuid('معرّف مساحة العمل غير صالح'),
  title: z.string().trim().min(1, 'عنوان المهمة مطلوب').max(200, 'العنوان طويل جداً'),
  instruction: z.string().trim().min(1, 'وصف المهمة مطلوب').max(20_000, 'وصف المهمة طويل جداً'),
  mode: z.enum(CODING_TASK_MODES),
  baseBranch: z.string().trim().min(1).max(200).default('main'),
  /*
    The card's facts, resolved by the server when the proposal is written
    (#2016). They ride in `args` because the card is drawn from the row, and
    the run ignores them: the control plane re-reads the workspace, the plan and
    the month's count, so a value the model supplied can never become a promise.
  */
  repo: z.string().max(1_000).optional(),
  branch: z.string().max(200).optional(),
  runnerMinutes: z.number().int().nonnegative().optional(),
  tasksUsed: z.number().int().nonnegative().optional(),
  tasksCap: z.number().int().nonnegative().optional(),
});

const CodingTaskStatusArgs = z.strictObject({
  taskId: z.string().uuid('معرّف المهمة غير صالح').optional(),
});

const CodingTaskDiffArgs = z.strictObject({
  taskId: z.string().uuid('معرّف المهمة غير صالح'),
  stepId: z.string().uuid('معرّف الخطوة غير صالح').optional(),
});

const CodingStepDecisionArgs = z.strictObject({
  taskId: z.string().uuid('معرّف المهمة غير صالح'),
  stepId: z.string().uuid('معرّف الخطوة غير صالح'),
});

const tools: ChatAgentTool[] = [
  // --- reads ---------------------------------------------------------------
  {
    name: 'list_certificates',
    kind: 'read',
    product: 'certificates',
    // The member's own certificates: the MCP door froze `list_mine`.
    capabilityName: 'list_mine',
    tier: 0,
    description: 'الشهادات التي حصل عليها العضو.',
    schema: NoArgs,
    async run(_args, context) {
      const certificates = await depsOf(context)
        .certificates.createRepository(context.supabase)
        .listByRecipient(context.userId);
      return certificates.map(toPublicCertificate);
    },
  },
  {
    name: 'get_certificate',
    kind: 'read',
    product: 'certificates',
    capabilityName: 'get',
    tier: 0,
    description: 'شهادة واحدة من شهادات العضو بمعرّفها، إن كانت من نصيبه.',
    schema: CertificateIdArgs,
    async run(args, context) {
      const { id } = CertificateIdArgs.parse(args);
      const certificates = await depsOf(context)
        .certificates.createRepository(context.supabase)
        .listByRecipient(context.userId);
      const certificate = certificates.find((item) => item.id === id);
      if (!certificate) return { found: false };
      return { found: true, certificate: toPublicCertificate(certificate) };
    },
  },
  {
    name: 'verify_certificate',
    kind: 'read',
    product: 'certificates',
    capabilityName: 'verify',
    tier: 0,
    description: 'التحقق من شهادة برمزها؛ الجواب هو نفسه الذي تعرضه صفحة التحقق العامة.',
    schema: VerifyCertificateArgs,
    async run(args, context) {
      const { code } = VerifyCertificateArgs.parse(args);
      // The public verifier is the read-only path the /verify page uses: same
      // format check, same limits, same verdict. Never a write path.
      return depsOf(context).certificates.verifyByCode(code, context.ip);
    },
  },
  {
    name: 'get_usage_state',
    kind: 'read',
    product: 'account',
    tier: 0,
    description: 'خطة العضو واستخدامه لما تسمح به الخطة.',
    schema: NoArgs,
    async run(_args, context) {
      return depsOf(context).plans.createUsageService().state(context.userId);
    },
  },
  {
    name: 'get_profile',
    kind: 'read',
    product: 'account',
    capabilityName: 'get',
    tier: 0,
    description: 'اسم العضو ومعرّفه وصورته وبريده ونبذته، من ملفه لا من بطاقة الهوية.',
    schema: NoArgs,
    async run(_args, context) {
      const answer = mcpAnswer(
        await getProfileHandler({ format: 'json' }, mcpContext(context, 'profile.read')),
        'تعذّر قراءة الملف الشخصي.'
      );
      // A non-admin turn never sees the admin flag, even though the MCP door
      // carries it. The identity block has no such field either (ADR-0182).
      return {
        email: answer.email ?? null,
        name: answer.name ?? null,
        username: answer.username ?? null,
        avatar_url: answer.avatar_url ?? null,
        bio: answer.bio ?? null,
      };
    },
  },
  {
    name: 'list_consultation_bookings',
    kind: 'read',
    product: 'consultations',
    tier: 0,
    description: 'حجوزات الاستشارة الخاصة بالعضو وحالتها.',
    schema: NoArgs,
    async run(_args, context) {
      return depsOf(context).consultation.createService().listMyBookings(context.userId);
    },
  },
  {
    name: 'list_consultation_options',
    kind: 'read',
    product: 'consultations',
    tier: 0,
    description: 'باقات الاستشارة المتاحة والمواعيد الفارغة، لاختيار ما يُحجز.',
    schema: NoArgs,
    async run(_args, context) {
      const service = depsOf(context).consultation.createService();
      const [packages, slots] = await Promise.all([
        service.getActivePackages(),
        service.getAvailableSlots(),
      ]);
      return { packages, slots };
    },
  },
  {
    name: 'list_training_applications',
    kind: 'read',
    product: 'training',
    tier: 0,
    description: 'طلبات الالتحاق بالتدريب الخاصة بالعضو وحالتها، كما تعرضها صفحة طلباتي.',
    schema: NoArgs,
    async run(_args, context) {
      return depsOf(context).training.createApplicationService().listMine(context.userId);
    },
  },
  {
    name: 'list_training_cohorts',
    kind: 'read',
    product: 'training',
    tier: 0,
    description: 'الدُّفعات المفتوحة للتدريب مع المقاعد المتاحة، لدُفعة يختارها العضو عند التقديم.',
    schema: NoArgs,
    async run(_args, context) {
      const cohorts = await depsOf(context)
        .training.createCohortsRepository()
        .list({ status: 'open' });
      return cohorts.map((cohort) => ({
        ...cohort,
        seats_left: trainingCohortSeatsLeft(cohort),
      }));
    },
  },
  {
    name: 'list_project_requests',
    kind: 'read',
    product: 'client-work',
    tier: 0,
    description: 'طلبات المشروع الخاصة بالعضو وحالتها، كما تعرضها صفحة طلباتي.',
    schema: NoArgs,
    async run(_args, context) {
      return depsOf(context).projectRequests.createService().listMine(context.userId);
    },
  },
  {
    name: 'list_my_posts',
    kind: 'read',
    product: 'community',
    // The member's own posts; the MCP door froze `list_posts`.
    capabilityName: 'list_posts',
    tier: 0,
    description: 'منشورات العضو ومسوداته في المجتمع.',
    schema: PostStatusArgs,
    async run(args, context) {
      const { status } = PostStatusArgs.parse(args);
      const posts = await depsOf(context)
        .posts.createRepository(context.supabase)
        .listPostsByAuthor(context.userId);
      return posts
        .filter((post) => !post.deleted_at && (!status || post.status === status))
        .map((post) => ({
          id: post.id,
          slug: post.slug,
          title: post.meta_title,
          status: post.status,
          updated_at: post.updated_at,
        }));
    },
  },
  {
    name: 'get_post_by_slug',
    kind: 'read',
    product: 'community',
    // A public post by its slug; the MCP door froze `get_post`.
    capabilityName: 'get_post',
    tier: 0,
    description: 'منشور منشور واحد برابطه.',
    schema: PostSlugArgs,
    async run(args, context) {
      const { slug } = PostSlugArgs.parse(args);
      const post = await depsOf(context)
        .posts.createRepository(context.supabase)
        .getPublishedPostBySlug(slug);
      if (!post) return { found: false };
      return {
        found: true,
        slug: post.slug,
        title: post.meta_title,
        content: post.content,
        status: post.status,
        published_at: post.published_at,
        is_mine: post.author_id === context.userId,
      };
    },
  },
  {
    name: 'list_post_comments',
    kind: 'read',
    product: 'community',
    capabilityName: 'list_comments',
    tier: 0,
    description: 'صفحة من تعليقات منشور عام، كما يقرأها زائر صفحة المنشور.',
    schema: ListCommentsArgs,
    async run(args, context) {
      const input = ListCommentsArgs.parse(args);
      return mcpAnswer(
        await listPostCommentsHandler(
          { ...input, format: 'json' },
          mcpContext(context, 'community.read')
        ),
        'تعذّر قراءة التعليقات.'
      );
    },
  },
  {
    name: 'get_habits_summary',
    kind: 'read',
    product: 'habitflow',
    tier: 0,
    description: 'ملخّص عادات العضو وتذكيراتها وإنجاز آخر سبعة أيام.',
    suggestedAsk: 'ماذا عندي اليوم؟',
    suggestedAskWhen: 'habits',
    schema: NoArgs,
    async run(_args, context) {
      const { service } = depsOf(context).habits.createService(context.userId, context.supabase);
      const habits = await service.getAllHabits();
      const today = damascusToday();
      const start = daysAgo(today, 6);
      const logs = await service.getLogs(start, today);

      const completions = new Map<string, number>();
      for (const log of logs) {
        if (log.completed) {
          completions.set(log.habitId, (completions.get(log.habitId) ?? 0) + 1);
        }
      }

      return {
        today,
        week_start: start,
        habits: habits.map((habit) => ({
          id: habit.id,
          name: habit.name,
          frequency: habit.frequency,
          reminder_time: habit.reminderTime ?? null,
          completed_last_7_days: completions.get(habit.id) ?? 0,
        })),
      };
    },
  },
  {
    name: 'get_expenses_summary',
    kind: 'read',
    product: 'spendtrack',
    tier: 0,
    description: 'مصروفات العضو هذا الشهر، وأحدث العمليات لاختيار واحدة لتعديلها.',
    suggestedAsk: 'كم صرفت هذا الشهر؟',
    schema: NoArgs,
    async run(_args, context) {
      const service = depsOf(context).spendtrack.createService(context.supabase);
      const today = damascusToday();
      const start = `${today.slice(0, 7)}-01`;

      const [total, recent] = await Promise.all([
        service.getTotalExpenses(context.userId, start, today, null),
        service.getTransactions({
          userId: context.userId,
          start,
          end: today,
          filterCategories: [],
          sort: 'date_desc',
          pageSize: 10,
        }),
      ]);

      return {
        month_start: start,
        today,
        total: total ?? 0,
        recent: recent.expenses.map((expense) => ({
          id: expense.id,
          amount: expense.amount,
          currency: expense.currency,
          date: expense.date,
          description: expense.description,
          category_id: expense.category_id,
        })),
      };
    },
  },
  {
    name: 'list_habits',
    kind: 'read',
    product: 'habitflow',
    tier: 0,
    description:
      'قائمة عادات العضو بأسمائها ومعرّفاتها وتكرارها وأهدافها وتذكيراتها. خذ المعرّف من هنا قبل تعديل عادة أو تسجيل إنجاز لها.',
    schema: ListHabitsArgs,
    async run(args, context) {
      const input = ListHabitsArgs.parse(args);
      return mcpAnswer(
        await listHabitsHandler(
          { page_size: input.limit ?? 100, offset: 0, format: 'json' },
          mcpContext(context, 'habitflow.read')
        ),
        'لم أقرأ قائمة عاداتك.'
      );
    },
  },
  {
    name: 'get_logs',
    kind: 'read',
    product: 'habitflow',
    tier: 0,
    description:
      'سجل إنجازات العادات بين تاريخين (YYYY-MM-DD)، مع تاريخ كل سجل وحالته وملاحظته. استخدمه حين يسأل العضو عمّا أنجزه في نطاق زمني.',
    schema: GetLogsArgs,
    async run(args, context) {
      const input = GetLogsArgs.parse(args);
      return mcpAnswer(
        await getLogsHandler(
          { start: input.start, end: input.end, page_size: 100, offset: 0, format: 'json' },
          mcpContext(context, 'habitflow.read')
        ),
        'لم أقرأ سجل العادات.'
      );
    },
  },
  {
    name: 'list_categories',
    kind: 'read',
    product: 'spendtrack',
    tier: 0,
    description:
      'تصنيفات المصروفات المتاحة للعضو، بأسمائها ومعرّفاتها. استخدم الاسم حين يسأل العضو عن تصنيف بعينه.',
    schema: NoArgs,
    async run(_args, context) {
      return mcpAnswer(
        await listCategoriesHandler({ format: 'json' }, mcpContext(context, 'spendtrack.read')),
        'لم أقرأ تصنيفات المصروفات.'
      );
    },
  },
  {
    name: 'list_transactions',
    kind: 'read',
    product: 'spendtrack',
    tier: 0,
    description:
      'عمليات المصروفات في نطاق زمني، مع مبلغ كل عملية وتاريخها ووصفها وتصنيفها. اكتب في search كلمة البحث كما قالها العضو (مثل «قهوة») لتقرأ العمليات نفسها وتجمع مبالغها، ولا تكتفِ بملخّص الشهر. إن تركت التاريخين فالنطاق هو هذا الشهر.',
    schema: ListTransactionsArgs,
    maxResultChars: 12_000,
    async run(args, context) {
      const input = ListTransactionsArgs.parse(args);
      return mcpAnswer(
        await listTransactionsHandler(
          {
            ...(input.start ? { start: input.start } : {}),
            ...(input.end ? { end: input.end } : {}),
            ...(input.search ? { search: input.search } : {}),
            page_size: input.limit ?? 100,
            offset: 0,
            format: 'json',
          },
          mcpContext(context, 'spendtrack.read')
        ),
        'لم أقرأ عمليات المصروفات.'
      );
    },
  },
  {
    name: 'get_summary',
    kind: 'read',
    product: 'spendtrack',
    tier: 0,
    description:
      'ملخّص مصروفات شهر: الإجمالي والتفصيل حسب التصنيف والميزانيات ومجاميع الأيام. استخدمه للصورة العامة، واستخدم list_transactions حين يحتاج الجواب عمليات بعينها.',
    schema: MonthArgs,
    async run(args, context) {
      const input = MonthArgs.parse(args);
      return mcpAnswer(
        await getSummaryHandler(
          { ...(input.month ? { month: input.month } : {}), format: 'json' },
          mcpContext(context, 'spendtrack.read')
        ),
        'لم أقرأ ملخّص المصروفات.'
      );
    },
  },
  {
    name: 'list_budgets',
    kind: 'read',
    product: 'spendtrack',
    tier: 0,
    description: 'ميزانيات العضو لشهر، عامّة أو لتصنيف بعينه. الشهر الافتراضي هو هذا الشهر.',
    schema: MonthArgs,
    async run(args, context) {
      const input = MonthArgs.parse(args);
      return mcpAnswer(
        await listBudgetsHandler(
          { ...(input.month ? { month: input.month } : {}), format: 'json' },
          mcpContext(context, 'spendtrack.read')
        ),
        'لم أقرأ ميزانياتك.'
      );
    },
  },

  // --- writes --------------------------------------------------------------
  {
    name: 'get_latest_news',
    kind: 'read',
    product: 'news',
    tier: 0,
    description:
      'ملخّص أخبار اليوم من صفحة الأخبار: تاريخ الملخّص وعنوانه ومقدّمته وأخباره كما تظهر للعضو، وبوسيط category أخبار تصنيف واحد فقط. عدد الأخبار يتبع خطة العضو، فما حُجب عنها لا يظهر هنا.',
    suggestedAsk: 'لخّص لي آخر الأخبار',
    schema: LatestNewsArgs,
    // A digest is at most twelve stories of a 420-character summary plus their
    // headline and the one line of why it matters; this bound carries the widest
    // day the workflow may publish without cutting the JSON a turn reads.
    maxResultChars: 12_000,
    async run(args, context) {
      const { category } = LatestNewsArgs.parse(args);
      const board = await newsBoardFor(context, category);

      if (!board.day) {
        return {
          has_any_digest: board.hasAnyDigest,
          date: null,
          stories: [],
          note: board.hasAnyDigest ? 'لا خبر في هذا التصنيف اليوم.' : 'لم يُنشر ملخّص أخبار بعد.',
        };
      }

      const { digest, stories } = board.day;
      return {
        date: digest.date,
        title: digest.title,
        lede: digest.lede,
        // The plan's allowance, when it hid stories from the day (ADR-0093).
        cards: board.cards,
        // What the member's own source selection did to the day; null when they
        // kept none.
        preferences: board.preferences,
        stories: stories.map(newsStoryCard),
      };
    },
  },
  {
    name: 'get_news_item',
    kind: 'read',
    product: 'news',
    tier: 0,
    description:
      'خبر واحد كامل بمعرّفه، كما يعيده get_latest_news: العنوان والملخّص وسبب الأهمية والمصدر ورابطه. واحد لا أكثر، فكل خبر بطاقة واحدة تسمح بها كل خطة.',
    schema: NewsItemArgs,
    async run(args, context) {
      const { id } = NewsItemArgs.parse(args);
      const story = await depsOf(context).news.createServiceFor(context.supabase).getStory(id);
      // The retained window is seven days, so "not found" is also "the site no
      // longer has it".
      if (!story) return { found: false };

      return {
        found: true,
        id: story.id,
        date: story.digestDate,
        category: NEWS_CATEGORY_LABELS[story.category],
        region: NEWS_REGION_LABELS[story.region],
        headline: story.headline,
        summary: story.summary,
        why_it_matters: story.whyItMatters,
        source: story.sourceName,
        source_url: story.sourceUrl,
        source_published_at: story.sourcePublishedAt,
      };
    },
  },
  {
    name: 'get_rate',
    kind: 'read',
    product: 'rates',
    tier: 0,
    description:
      'سعر صرف عملة مقابل أخرى الآن من صفحة أسعار الصرف: الوحدة من from تساوي كم من to، مع تاريخ التسعير (as_of) ووقت القراءة. يعيد السعر الرسمي ودائماً السعر الموازي إن وُجد.',
    schema: RatePairArgs,
    async run(args, context) {
      const { from, to } = RatePairArgs.parse(args);
      const unknown = [from, to].find((code) => !DISPLAY_CURRENCY_SET.has(code));
      if (unknown) {
        return {
          error: `لا يتابع الموقع عملة «${unknown}». العملات المتاحة: ${DISPLAY_CURRENCY_CODES.join('، ')}`,
        };
      }

      const board = await depsOf(context).rates.createService(context.supabase).getBoard();
      if (!board) return { error: 'لا توجد أسعار حفظها الخادم بعد. تُحدَّث أسعار الصرف يوميًّا.' };

      const lookup = buildLookup(board);
      const official = pairQuote(board, lookup, from, to, 'official');
      if (!official) return { error: `تعذّر حساب سعر ${from}/${to}.` };

      // The parallel market is quoted per base currency; a cross pair's parallel
      // value would blend two markets, which the site never shows.
      const parallel =
        from === board.base && lookup.parallel[to] !== undefined
          ? pairQuote(board, lookup, from, to, 'parallel')
          : null;

      return {
        pair: `${from}/${to}`,
        base: board.base,
        read_at: new Date().toISOString(),
        quote_date: board.providerQuoteDate,
        stale: board.isStale,
        official,
        parallel,
      };
    },
  },
  {
    name: 'get_rate_history',
    kind: 'read',
    product: 'rates',
    tier: 0,
    description:
      'تاريخ سعر عملة أو ذهب/فضّة مقابل الدولار من صفحة أسعار الصرف: نقاط يومية للفترة 1W أو 1M أو 1Y، بخطّ رسم بياني على رسم الصفحة. مع أساس السعر الرسمي أو الموازي للعملات المزدوجة.',
    schema: RateHistoryArgs,
    // A year of daily points is the widest series the page draws; the compact
    // [date, value] pairs keep all of it inside one turn's answer.
    maxResultChars: 12_000,
    async run(args, context) {
      const input = RateHistoryArgs.parse(args);
      const range = input.range ?? '1M';
      const basis = input.basis ?? 'official';
      const series = await depsOf(context)
        .rates.createService(context.supabase)
        .getSeries(input.code, range, basis);

      if (!series || series.points.length === 0) {
        return { found: false, code: input.code, range, basis };
      }

      const values = series.points.map((point) => point.value);
      const first = series.points[0]!;
      const last = series.points[series.points.length - 1]!;

      return {
        found: true,
        code: series.code,
        kind: series.kind,
        range,
        basis,
        read_at: new Date().toISOString(),
        columns: ['date', 'value'],
        points: series.points.map((point) => [point.date, point.value]),
        summary: {
          points: series.points.length,
          first: { date: first.date, value: first.value },
          last: { date: last.date, value: last.value },
          min: Math.min(...values),
          max: Math.max(...values),
          change_pct: computeChangePct(last.value, first.value),
        },
      };
    },
  },
  {
    name: 'list_surahs',
    kind: 'read',
    product: 'quran',
    tier: 0,
    description:
      'قائمة سور القرآن الـ114 كما تعرضها صفحة القرآن: رقم السورة واسمها وعدد آياتها ومكّية أو مدنية. اقرئي منها لتختاري سورة يطلبها العضو، ولا تعيدي القائمة كاملة إلا إن طلبها.',
    suggestedAsk: 'اقترح لي سورة أقرأها اليوم',
    suggestedAskWhen: 'quran-reading',
    schema: NoArgs,
    maxResultChars: 12_000,
    async run() {
      const surahs = await listSurahs();
      return { count: surahs.length, surahs };
    },
  },
  {
    name: 'get_surah',
    kind: 'read',
    product: 'quran',
    tier: 0,
    description:
      'سورة واحدة من صفحة القرآن بآياتها المرقّمة، بوسيط surah (1 إلى 114) ووسيطَي from وto لآية البداية والنهاية. بلا from تبدأ من الآية الأولى، وبلا to تعيد ' +
      `${SURAH_VERSE_WINDOW} آية، فالسورة الطويلة تُقرأ على دفعات ويقول الجواب truncated إن بقي منها شيء.`,
    schema: SurahArgs,
    maxResultChars: 12_000,
    async run(args) {
      const input = SurahArgs.parse(args);
      const reading = await readSurah(input.surah, input.from, input.to);
      if (!reading) return { found: false };

      return {
        found: true,
        surah: { number: reading.number, name: reading.name },
        ayah_count: reading.ayahCount,
        from: reading.from,
        to: reading.to,
        verses: reading.verses,
        truncated: reading.truncated,
        next_from: reading.truncated ? reading.to + 1 : null,
      };
    },
  },
  {
    name: 'get_verse',
    kind: 'read',
    product: 'quran',
    tier: 0,
    description:
      'آية واحدة بمرجعها: surah رقم السورة وayah رقم الآية داخلها (كلتاهما تبدأ من 1). تعيد نصّ الآية واسم سورتها وعدد آياتها، فالإشارة مثل «البقرة 255» تُقرأ وحدها.',
    schema: VerseArgs,
    maxResultChars: 4_000,
    async run(args) {
      const input = VerseArgs.parse(args);
      const verse = await readVerse(input.surah, input.ayah);
      if (!verse) return { found: false };

      return {
        found: true,
        surah: verse.surah,
        ayah: verse.number,
        ayah_count: verse.ayahCount,
        text: verse.text,
      };
    },
  },
  {
    name: 'search_quran',
    kind: 'read',
    product: 'quran',
    tier: 0,
    description:
      'بحث نصّي في القرآن بمحرّك صفحة القرآن نفسه (لا فهرس ثانٍ): يعيد total عدد الآيات المطابقة وأول hits منها، كلٌّ برقم سورتها واسمها ورقم الآية ونصّها. البحث يتجاهل التشكيل ويقبل الصيغ الإملائية المختلفة.',
    schema: QuranSearchArgs,
    maxResultChars: 12_000,
    async run(args) {
      const input = QuranSearchArgs.parse(args);
      const limit = input.limit ?? 5;
      const { total, hits } = await searchQuran(input.query, limit);

      return {
        query: input.query,
        total,
        returned: hits.length,
        hits: hits.map((hit) => ({
          surah: hit.surah,
          ayah: hit.number,
          text: hit.text,
        })),
      };
    },
  },
  {
    name: 'list_athkar_sets',
    kind: 'read',
    product: 'athkar',
    tier: 0,
    description:
      'مجموعتا الأذكار في صفحة الأذكار: أذكار الصباح وأذكار المساء، لكلٍّ دورها واسمها وعدد أذكارها. اقرئيها لتختاري المجموعة التي يسأل عنها العضو.',
    schema: NoArgs,
    async run() {
      return { sets: await listAthkarSets() };
    },
  },
  {
    name: 'get_athkar',
    kind: 'read',
    product: 'athkar',
    tier: 0,
    description:
      'مجموعة أذكار كاملة بوسيط period (morning أو evening): عنوانها وأذكارها بترتيب الصفحة، لكلٍّ نصّه وعدد مرّاته وفضله إن ورد ومصدره من السنّة. النصّ يُنقل كما هو ولا يُفسَّر ولا يُستنبط منه حكم.',
    schema: AthkarArgs,
    maxResultChars: 12_000,
    async run(args) {
      const input = AthkarArgs.parse(args);
      const collection = await readAthkarSet(input.period);
      if (!collection) return { found: false };

      return {
        found: true,
        period: collection.period,
        title: collection.title,
        count: collection.items.length,
        items: collection.items.map((item) => ({
          id: item.id,
          text: item.text,
          repeat: item.repeat,
          virtue: item.virtue ?? null,
          source: item.source,
        })),
      };
    },
  },
  {
    name: 'get_scan_history',
    kind: 'read',
    product: 'scan',
    tier: 0,
    description:
      'آخر الرموز التي مسحها العضو بماسح الصفحة: نوع كل رمز (رابط، شبكة WiFi، رمز تحقّق بخطوتين، جهة اتصال…) والتسمية التي تعرّفه (مضيف الرابط أو اسم الشبكة أو اسم الجهة) وآخر يوم مسحه وعدد مرّاته. لا يعيد الرمز نفسه ولا أي كلمة سر أو مفتاح: السجل ملخّص لا نسخة.',
    schema: ScanHistoryArgs,
    maxResultChars: 8_000,
    async run(args, context) {
      const input = ScanHistoryArgs.parse(args);
      const entries = await depsOf(context)
        .scanHistory.createService(context.supabase)
        .list(context.userId);
      const limit = input.limit ?? 20;

      return {
        count: entries.length,
        entries: entries.slice(0, limit).map((entry) => ({
          kind: entry.kind,
          kind_label: SCAN_KIND_LABELS[entry.kind],
          label: entry.label,
          last_seen_date: entry.lastSeenDate,
          seen_count: entry.seenCount,
        })),
        note:
          entries.length === 0
            ? 'لا سجل مسح بعد. يُحفظ الرمز في السجل بعد أن يمسحه العضو وهو مسجّل الدخول.'
            : null,
      };
    },
  },
  {
    name: 'list_links',
    kind: 'read',
    product: 'linksnap',
    tier: 0,
    description:
      'روابط العضو المختصرة في LinkSnap: رمز كل رابط ووجهته وتاريخ إنشائه وتعديله، وإن كان موقوفاً أو محمياً بكلمة سر أو تنتهي صلاحيته، مع العدد الإجمالي وإن كانت هناك صفحة تالية. اقرأها لتختار رابطاً بعينه.',
    schema: ListLinksArgs,
    maxResultChars: 8_000,
    async run(args, context) {
      const input = ListLinksArgs.parse(args);
      return mcpAnswer(
        await listLinksHandler(
          {
            page_size: input.limit ?? 20,
            offset: input.offset ?? 0,
            format: 'json',
          },
          mcpContext(context, 'linksnap.read')
        ),
        'لم أقرأ روابطك المختصرة.'
      );
    },
  },
  {
    name: 'get_analytics',
    kind: 'read',
    product: 'linksnap',
    tier: 0,
    description:
      'إحصاءات رابط مختصر واحد برمزه: عدد النقرات، وتوزيعها على الأيام والدول والأجهزة، وأشهر المصادر، وآخر النقرات. وسيط days يحدّد عدد الأيام الماضية، وبدونه تكون الإحصاءات من كل الوقت. ولا تُقرأ إلا إحصاءات رابط يملكه العضو.',
    schema: LinkAnalyticsArgs,
    maxResultChars: 8_000,
    async run(args, context) {
      const input = LinkAnalyticsArgs.parse(args);
      return mcpAnswer(
        await getAnalyticsHandler(
          { code: input.code, ...(input.days ? { days: input.days } : {}), format: 'json' },
          mcpContext(context, 'linksnap.read')
        ),
        'لم أقرأ إحصاءات هذا الرابط.'
      );
    },
  },
  {
    name: 'list_notes',
    kind: 'read',
    product: 'notes',
    tier: 0,
    description:
      'ملاحظات العضو التي كتبها على جهازه: اسم كل ملاحظة (أول سطر فيها) وتاريخ آخر تعديل لها، دون الملاحظات المحذوفة. خذ منها المعرّف والاسم حين يطلب العضو قراءة ملاحظة أو تعديلها أو حذفها.',
    schema: ListNotesArgs,
    maxResultChars: 8_000,
    async run(args, context) {
      const { limit } = ListNotesArgs.parse(args);
      const snapshot = await depsOf(context)
        .notes.createService(context.supabase)
        .getSyncSnapshot(context.userId);
      const notes = snapshot.notes
        .filter((note) => note.deletedAt === null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

      return {
        count: notes.length,
        notes: notes.slice(0, limit ?? 20).map((note) => ({
          id: note.id,
          name: noteName(note.body),
          updated_at: note.updatedAt,
        })),
        ...(notes.length === 0 ? { note: 'لا ملاحظات بعد.' } : {}),
      };
    },
  },
  {
    name: 'get_note',
    kind: 'read',
    product: 'notes',
    tier: 0,
    description:
      'نصّ ملاحظة واحدة بمعرّفها، كما كتبها العضو على جهازه. إن كانت الملاحظة محذوفة أو غير موجودة فالجواب found: false.',
    schema: NoteIdArgs,
    maxResultChars: 12_000,
    async run(args, context) {
      const { id } = NoteIdArgs.parse(args);
      const note = await depsOf(context)
        .notes.createService(context.supabase)
        .getNote(context.userId, id);
      if (!note || note.deletedAt !== null) return { found: false };
      return {
        found: true,
        id: note.id,
        name: noteName(note.body),
        body: note.body,
        created_at: note.createdAt,
        updated_at: note.updatedAt,
      };
    },
  },
  {
    name: 'create_post_draft',
    kind: 'write',
    product: 'community',
    tier: 1,
    description: 'إنشاء مسودة منشور في المجتمع بعنوان ونصّ.',
    schema: CreateDraftArgs,
    async run(args, context) {
      const input = CreateDraftArgs.parse(args);
      const id = crypto.randomUUID();
      const created = await depsOf(context)
        .posts.createService(context.supabase)
        .createDraft(context.userId, {
          slug: slugOf(input.meta_title, id),
          content: input.content,
          metaTitle: input.meta_title,
        });
      return { post_id: created.id };
    },
  },
  {
    name: 'edit_post_draft',
    kind: 'write',
    product: 'community',
    tier: 1,
    description: 'تعديل نصّ مسودة منشور قائمة.',
    schema: EditDraftArgs,
    async run(args, context) {
      const input = EditDraftArgs.parse(args);
      const posts = depsOf(context).posts.createRepository(context.supabase);
      const post = await posts.getPostForUser(input.post_id, context.userId);
      if (!post) return { error: 'لم أجد هذه المسودة' };
      if (post.status !== 'draft') return { error: 'لا يمكن تعديل منشور بعد نشره' };

      await posts.updatePost(input.post_id, context.userId, {
        slug: post.slug,
        content: input.content,
      });
      return { post_id: input.post_id };
    },
  },
  {
    name: 'publish_post_draft',
    kind: 'write',
    product: 'community',
    tier: 2,
    description: 'نشر مسودة منشور قائمة.',
    schema: PublishDraftArgs,
    async run(args, context) {
      const input = PublishDraftArgs.parse(args);
      const posts = depsOf(context).posts.createRepository(context.supabase);
      const post = await posts.getPostForUser(input.post_id, context.userId);
      if (!post) return { error: 'لم أجد هذه المسودة' };
      if (post.status !== 'draft') return { error: 'هذا المنشور ليس مسودة' };

      const published = await posts.publishPost(input.post_id, context.userId);
      return { post_id: input.post_id, slug: published.slug };
    },
  },
  {
    name: 'unpublish_post_draft',
    kind: 'write',
    product: 'community',
    capabilityName: 'unpublish_post',
    tier: 1,
    description: 'إعادة منشور نشره العضو إلى المسودات.',
    schema: PostIdArgs,
    async run(args, context) {
      const input = PostIdArgs.parse(args);
      return mcpAnswer(
        await unpublishPostHandler(
          { id: input.id, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر إعادة المنشور إلى المسودات.'
      );
    },
  },
  {
    name: 'delete_post',
    kind: 'write',
    product: 'community',
    capabilityName: 'delete_post',
    tier: 3,
    description: 'حذف منشور يملكه العضو نهائياً.',
    schema: PostIdArgs,
    async run(args, context) {
      const input = PostIdArgs.parse(args);
      const posts = depsOf(context).posts.createRepository(context.supabase);
      const post = await posts.getPostForUser(input.id, context.userId);
      if (!post) return { error: 'لم أجد هذا المنشور' };
      return mcpAnswer(
        await deletePostHandler(
          { id: input.id, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر حذف المنشور.'
      );
    },
  },
  {
    name: 'set_post_like',
    kind: 'write',
    product: 'community',
    capabilityName: 'set_like',
    tier: 1,
    description: 'جعل إعجاب العضو بمنشور إمّا قائماً أو مزالاً؛ إعادته لا تبدّل الحالة.',
    schema: SetLikeArgs,
    async run(args, context) {
      const input = SetLikeArgs.parse(args);
      return mcpAnswer(
        await setPostLikeHandler(
          { ...input, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر ضبط الإعجاب.'
      );
    },
  },
  {
    name: 'create_post_comment',
    kind: 'write',
    product: 'community',
    capabilityName: 'create_comment',
    tier: 2,
    description: 'تعليق عام على منشور، باسم العضو الذي طلبه.',
    schema: CreateCommentArgs,
    async run(args, context) {
      const input = CreateCommentArgs.parse(args);
      return mcpAnswer(
        await createPostCommentHandler(
          { ...input, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر كتابة التعليق.'
      );
    },
  },
  {
    name: 'edit_post_comment',
    kind: 'write',
    product: 'community',
    capabilityName: 'edit_comment',
    tier: 1,
    description: 'تعديل تعليق كتبه العضو بنفسه.',
    schema: EditCommentArgs,
    async run(args, context) {
      const input = EditCommentArgs.parse(args);
      return mcpAnswer(
        await editPostCommentHandler(
          { ...input, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر تعديل التعليق.'
      );
    },
  },
  {
    name: 'delete_post_comment',
    kind: 'write',
    product: 'community',
    capabilityName: 'delete_comment',
    tier: 1,
    description: 'حذف تعليق كتبه العضو بنفسه أو تعليق على منشوره.',
    schema: DeleteCommentArgs,
    async run(args, context) {
      const input = DeleteCommentArgs.parse(args);
      // `body` is for the confirmation card only; the handler never forwards it.
      return mcpAnswer(
        await deletePostCommentHandler(
          { id: input.id, format: 'json' },
          mcpContext(context, 'community.write')
        ),
        'تعذّر حذف التعليق.'
      );
    },
  },
  {
    name: 'record_expense',
    kind: 'write',
    product: 'spendtrack',
    // The turn froze this name; the MCP door froze `create_expense` (ADR-0183).
    capabilityName: 'create_expense',
    tier: 1,
    description: 'تسجيل مصروف بمبلغ وتصنيف بالاسم.',
    schema: RecordExpenseArgs,
    async run(args, context) {
      const input = RecordExpenseArgs.parse(args);
      const categories = await categoriesByName(context);
      const categoryId = categories.get(input.category);
      if (!categoryId) return unknownCategory(input.category, categories);

      const id = await depsOf(context)
        .spendtrack.createService(context.supabase)
        .createExpense(context.userId, {
          amount: input.amount,
          category_id: categoryId,
          date: input.date ?? damascusToday(),
          description: input.description ?? null,
          currency: input.currency ?? null,
        });
      return { expense_id: id };
    },
  },
  {
    name: 'edit_expense',
    kind: 'write',
    product: 'spendtrack',
    capabilityName: 'update_expense',
    tier: 1,
    description: 'تعديل مبلغ مصروف أو تصنيفه.',
    schema: EditExpenseArgs,
    async run(args, context) {
      const input = EditExpenseArgs.parse(args);
      if (input.amount === undefined && !input.category) {
        return { error: 'لم يصل أي تعديل' };
      }

      const update: { amount?: number; category_id?: string } = {};
      if (input.amount !== undefined) update.amount = input.amount;
      if (input.category) {
        const categories = await categoriesByName(context);
        const categoryId = categories.get(input.category);
        if (!categoryId) return unknownCategory(input.category, categories);
        update.category_id = categoryId;
      }

      await depsOf(context)
        .spendtrack.createService(context.supabase)
        .updateExpense(input.expense_id, context.userId, update);
      return { expense_id: input.expense_id };
    },
  },
  {
    name: 'create_habit',
    kind: 'write',
    product: 'habitflow',
    tier: 1,
    description: 'إنشاء عادة جديدة باسمها وتكرارها.',
    schema: CreateHabitArgs,
    async run(args, context) {
      const input = CreateHabitArgs.parse(args);
      const habit = await depsOf(context)
        .habits.createService(context.userId, context.supabase)
        .service.createHabit({
          name: input.name,
          ...(input.frequency ? { frequency: input.frequency } : {}),
        });
      return { habit_id: habit.id, name: habit.name };
    },
  },
  {
    name: 'set_habit_reminder',
    kind: 'write',
    product: 'habitflow',
    tier: 1,
    description: 'ضبط تذكير عادة على وقت HH:mm، أو إزالته بوقت فارغ.',
    schema: HabitReminderArgs,
    async run(args, context) {
      const input = HabitReminderArgs.parse(args);
      const { service } = depsOf(context).habits.createService(context.userId, context.supabase);
      const habits = await service.getAllHabits();
      const habit = habits.find((candidate) => candidate.name.trim() === input.habit_name.trim());
      if (!habit) return { error: 'لا توجد عادة بهذا الاسم' };

      await service.updateHabit(habit.id, { reminderTime: input.reminder_time });
      return { habit_id: habit.id, reminder_time: input.reminder_time };
    },
  },
  {
    name: 'update_habit',
    kind: 'write',
    product: 'habitflow',
    tier: 1,
    description:
      'تعديل عادة قائمة بمعرّفها: اسمها أو تكرارها أو هدفها أو تذكيرها. المعرّف من list_habits، وكل حقل يُترك فارغاً يبقى كما هو.',
    schema: UpdateHabitArgs,
    async run(args, context) {
      const input = UpdateHabitArgs.parse(args);
      return mcpAnswer(
        await updateHabitHandler(
          {
            id: input.id,
            ...(input.name ? { name: input.name } : {}),
            ...(input.frequency ? { frequency: input.frequency } : {}),
            ...('target' in input ? { target: input.target } : {}),
            ...('target_period' in input ? { target_period: input.target_period } : {}),
            ...('reminder_time' in input ? { reminder_time: input.reminder_time } : {}),
            ...('archived' in input ? { archived: input.archived } : {}),
            format: 'json',
          },
          mcpContext(context, 'habitflow.write')
        ),
        'لم أعدّل العادة.'
      );
    },
  },
  {
    name: 'toggle_log',
    kind: 'write',
    product: 'habitflow',
    tier: 1,
    description:
      'تسجيل إنجاز عادة في يوم بعينه، أو إلغاؤه. المعرّف من list_habits، والتاريخ بصيغة YYYY-MM-DD، والحالة مكتملة أو غير مكتملة.',
    schema: ToggleLogArgs,
    async run(args, context) {
      const input = ToggleLogArgs.parse(args);
      return mcpAnswer(
        await toggleLogHandler(
          {
            habit_id: input.habit_id,
            date: input.date,
            completed: input.completed,
            format: 'json',
          },
          mcpContext(context, 'habitflow.write')
        ),
        'لم أسجّل إنجاز العادة.'
      );
    },
  },
  {
    name: 'delete_habit',
    kind: 'write',
    product: 'habitflow',
    tier: 3,
    description:
      'أرشفة عادة يملكها العضو بمعرّفها واسمها كما تظهر في القائمة. لا يُنفَّذ داخل الجولة؛ تُعرض بطاقة تسمّي العادة، ولا تُحذف إلا بعد تأكيد العضو.',
    schema: DeleteHabitArgs,
    async run(args, context) {
      const input = DeleteHabitArgs.parse(args);
      const habits = await depsOf(context)
        .habits.createService(context.userId, context.supabase)
        .service.getAllHabits();
      const habit = habits.find((candidate) => candidate.id === input.id);
      if (!habit) return { error: 'لم أجد هذه العادة' };
      // The name on the card is a typed target: it must name this very row.
      if (habit.name.trim().toLocaleLowerCase() !== input.name.trim().toLocaleLowerCase()) {
        return { error: 'اسم العادة غير مطابق' };
      }
      return mcpAnswer(
        await deleteHabitHandler(
          { id: input.id, format: 'json' },
          mcpContext(context, 'habitflow.write')
        ),
        'لم أحذف العادة.'
      );
    },
  },
  {
    name: 'create_category',
    kind: 'write',
    product: 'spendtrack',
    tier: 1,
    description:
      'إنشاء تصنيف مصروفات باسمه، ولونه اختياري؛ إن لم يُذكر اختير له لون من اسمه. يُعرض وصف التصنيف في بطاقة قبل الحفظ.',
    schema: CreateCategoryArgs,
    async run(args, context) {
      const input = CreateCategoryArgs.parse(args);
      return mcpAnswer(
        await createCategoryHandler(
          {
            name: input.name,
            color_hex: input.color_hex ?? colorFromName(input.name),
            format: 'json',
          },
          mcpContext(context, 'spendtrack.write')
        ),
        'لم أنشئ التصنيف.'
      );
    },
  },
  {
    name: 'set_budget',
    kind: 'write',
    product: 'spendtrack',
    tier: 1,
    description:
      'تحديد ميزانية شهرية بمبلغ، عامّة أو لتصنيف يُذكر بالاسم. الكتابة على شهر وتصنيف موجودين تعدّل المبلغ، فهي قابلة للرجوع بتحديد مبلغ آخر، ولا تحذف أي سجل.',
    schema: SetBudgetArgs,
    async run(args, context) {
      const input = SetBudgetArgs.parse(args);
      let categoryId: string | undefined;
      if (input.category) {
        const categories = await categoriesByName(context);
        categoryId = categories.get(input.category);
        if (!categoryId) return unknownCategory(input.category, categories);
      }
      return mcpAnswer(
        await setBudgetHandler(
          {
            month: input.month ?? damascusToday().slice(0, 7),
            amount: input.amount,
            ...(categoryId ? { category_id: categoryId } : {}),
            format: 'json',
          },
          mcpContext(context, 'spendtrack.write')
        ),
        'لم أحدّد الميزانية.'
      );
    },
  },
  {
    name: 'delete_expense',
    kind: 'write',
    product: 'spendtrack',
    tier: 3,
    description:
      'حذف مصروف يملكه العضو بمعرّفه ووصفه كما يظهر في القائمة. لا يُنفَّذ داخل الجولة؛ تُعرض بطاقة تسمّي المصروف، ولا يُحذف إلا بعد تأكيد العضو.',
    schema: DeleteExpenseArgs,
    async run(args, context) {
      const input = DeleteExpenseArgs.parse(args);
      const found = await depsOf(context)
        .spendtrack.createService(context.supabase)
        .getTransactions({
          userId: context.userId,
          start: '2000-01-01',
          end: '2100-12-31',
          filterCategories: [],
          sort: 'date_desc',
          pageSize: 100,
          search: input.name,
        });
      const expense = found.expenses.find((candidate) => candidate.id === input.expense_id);
      if (!expense) return { error: 'لم أجد هذا المصروف' };
      // The name on the card is a typed target: the description must name this
      // very row. A mis-targeted card must never delete the expense.
      if (
        (expense.description ?? '').trim().toLocaleLowerCase() !==
        input.name.trim().toLocaleLowerCase()
      ) {
        return { error: 'وصف المصروف غير مطابق' };
      }
      return mcpAnswer(
        await deleteExpenseHandler(
          { id: input.expense_id, format: 'json' },
          mcpContext(context, 'spendtrack.write')
        ),
        'لم أحذف المصروف.'
      );
    },
  },
  {
    name: 'book_consultation',
    kind: 'write',
    product: 'consultations',
    tier: 2,
    description: 'حجز استشارة بباقة ومواعيد وبيانات التواصل.',
    schema: BookConsultationArgs,
    async run(args, context) {
      const input = BookConsultationArgs.parse(args);
      const booking = await depsOf(context).consultation.createService().createBooking(input, {
        userId: context.userId,
        ip: context.ip,
      });
      return { booking_id: booking.id, reference_code: booking.referenceCode };
    },
  },
  {
    name: 'cancel_consultation',
    kind: 'write',
    product: 'consultations',
    tier: 3,
    description:
      'إلغاء حجز استشارة يملكه العضو بمعرّفه ورمزه. لا يُنفَّذ داخل الجولة؛ تُعرض بطاقة تسمّي الحجز، ولا يُلغى إلا بعد تأكيد العضو، وتُحرَّر مواعيده.',
    schema: CancelConsultationArgs,
    async run(args, context) {
      const input = CancelConsultationArgs.parse(args);
      const booking = await depsOf(context)
        .consultation.createService()
        .cancelMyBooking(context.userId, input.booking_id, input.name);
      return {
        booking_id: booking.id,
        reference_code: booking.reference_code,
        status: booking.status,
      };
    },
  },
  {
    name: 'apply_training',
    kind: 'write',
    product: 'training',
    tier: 2,
    description: 'تقديم طلب التحاق بدورة تدريبية.',
    schema: ApplyTrainingArgs,
    async run(args, context) {
      const input = ApplyTrainingArgs.parse(args);
      const application = await depsOf(context).training.createApplicationService().submit(input, {
        userId: context.userId,
        ip: context.ip,
      });
      return { application_id: application.id };
    },
  },
  {
    name: 'submit_project_request',
    kind: 'write',
    product: 'client-work',
    tier: 2,
    description: 'إرسال طلب مشروع بوصفه وبيانات التواصل.',
    schema: ProjectRequestArgs,
    async run(args, context) {
      const input = ProjectRequestArgs.parse(args);
      const request = await depsOf(context).projectRequests.createService().submit(input, {
        userId: context.userId,
        ip: context.ip,
      });
      return { request_id: request.id };
    },
  },
  {
    name: 'change_display_name',
    kind: 'write',
    product: 'account',
    tier: 1,
    description: 'تغيير اسم العرض فقط؛ لا بريد ولا كلمة مرور ولا حذف حساب.',
    schema: ChangeNameArgs,
    async run(args, context) {
      const input = ChangeNameArgs.parse(args);
      const updated = await depsOf(context)
        .users.createProfileService(context.supabase)
        .updateName(context.userId, input.name);
      return { name: updated.name };
    },
  },
  {
    name: 'update_profile',
    kind: 'write',
    product: 'account',
    capabilityName: 'update',
    tier: 1,
    description: 'تعديل الاسم أو النبذة أو رابط الصورة في ملف العضو، بالقدر الذي يتيحه الموقع.',
    schema: UpdateProfileArgs,
    async run(args, context) {
      const input = UpdateProfileArgs.parse(args);
      const answer = mcpAnswer(
        await updateProfileHandler(
          {
            ...input,
            format: 'json',
          },
          mcpContext(context, 'profile.write')
        ),
        'تعذّر تعديل الملف الشخصي.'
      );
      return {
        name: answer.name ?? null,
        bio: answer.bio ?? null,
        avatar_url: answer.avatar_url ?? null,
      };
    },
  },
  {
    name: 'remember',
    kind: 'write',
    product: 'account',
    tier: 1,
    description:
      'حفظ أمر يطلب العضو أن يتذكّره نور في وقت لاحق: تفضيل أو قرار أو معلومة عنه. لا يحفظ كلمة مرور ولا رمزاً ولا بيانات بطاقة. استخدمه حين يقول «تذكّر» أو «احفظ»، ولا تدّعِ التذكّر دون استدعائه.',
    schema: RememberArgs,
    async run(args, context) {
      const input = RememberArgs.parse(args);
      const memory = await depsOf(context)
        .memory.createFor(context.supabase)
        .remember({
          userId: context.userId,
          text: input.text,
          ...(input.kind ? { kind: input.kind } : {}),
        });
      return { memory_id: memory.id, text: memory.text };
    },
  },
  {
    name: 'create_reminder',
    kind: 'write',
    product: 'assistant',
    tier: 1,
    description:
      'جدولة تذكير يقول فيه العضو جملته بنفسه في وقت يختاره. استخدميه حين يقول «ذكّرني» في وقت لاحق، وليس هو «تذكّر» الذي يحفظ تفضيلاً دائماً. مرّري جملته كما قالها في text، ووقتاً واحداً: after_minutes للوقت النسبي («بعد ساعتين» = 120)، أو at بصيغة HH:MM بتوقيت العضو مع day_offset إن حدّد يوماً (0 اليوم، 1 غداً). لا تحسبي فرق التوقيت ولا تكتبي تاريخاً؛ الخادم يعرف منطقة العضو. يبقى التذكير اقتراحاً حتى يؤكّده العضو، وبعده يصل في المحادثة وعلى الهاتف.',
    schema: CreateReminderArgs,
    async run(args, context) {
      const input = CreateReminderArgs.parse(args);
      const tasks = depsOf(context).tasks.createRepository(context.supabase);
      const now = new Date();

      // The row snapshots the member's zone; a later profile change cannot move
      // a reminder that was already promised at a wall-clock time.
      const stored = await tasks.timeZone(context.userId);
      const timezone =
        stored && isSupportedTimeZone(stored.trim()) ? stored.trim() : MEMBER_TIME_ZONE_DEFAULT;

      const moment = reminderMoment(
        {
          afterMinutes: input.after_minutes,
          at: input.at,
          dayOffset: input.day_offset,
        },
        timezone,
        now
      );
      if (!moment) return { error: AGENT_REMINDER_TIME_INVALID };

      const reminder = await tasks.create({
        userId: context.userId,
        kind: 'reminder',
        prompt: input.text,
        // The schedule is the instant the wall clock named, so the drain has
        // nothing left to interpret when it claims the row.
        schedule: moment.at.toISOString(),
        timezone,
        nextRunAt: moment.at,
        budget: AGENT_REMINDER_BUDGET,
        createdBy: 'member',
      });

      return {
        reminder_id: reminder.id,
        at: moment.at.toISOString(),
        time: formatMemberClock(moment.clock),
        day: moment.day,
        day_offset: moment.dayOffset,
        timezone,
      };
    },
    // The card is drawn before the tool runs, so it cannot know the resolved
    // instant. This is the line the member reads after their tap: the time they
    // named, in their own zone, from the answer the server actually stored.
    confirmation(result) {
      const answer = (typeof result === 'object' && result !== null ? result : {}) as Record<
        string,
        unknown
      >;
      const time = typeof answer.time === 'string' ? answer.time.trim() : '';
      if (!time) return null;

      const offset = Number(answer.day_offset ?? 0);
      return `سأذكّرك ${formatReminderDay(Number.isFinite(offset) ? offset : 0)}الساعة ${time} بتوقيتك المحلي.`;
    },
  },
  {
    name: 'create_link',
    kind: 'write',
    product: 'linksnap',
    tier: 1,
    description:
      'اختصار رابط بعنوانه الأصلي، ويمكن اختيار رمز مخصّص وتاريخ انتهاء وكلمة مرور. قل «اختصر هذا الرابط» عند طلب الاختصار؛ يبقى الأمر بطاقة حتى يؤكّده العضو، وبعد التأكيد يُعاد الرابط المختصر.',
    schema: CreateLinkArgs,
    async run(args, context) {
      const input = CreateLinkArgs.parse(args);
      const answer = mcpAnswer(
        await createLinkHandler(
          {
            url: input.url,
            ...(input.code ? { code: input.code } : {}),
            ...(input.expires_at ? { expires_at: input.expires_at } : {}),
            ...(input.password ? { password: input.password } : {}),
            format: 'json',
          },
          mcpContext(context, 'linksnap.write')
        ),
        'لم أختصر الرابط.'
      );
      if ('error' in answer) return answer;
      const code = typeof answer.code === 'string' ? answer.code : '';
      return { ...answer, short_url: code ? shortLinkUrl(context, code) : null };
    },
  },
  {
    name: 'update_link',
    kind: 'write',
    product: 'linksnap',
    tier: 1,
    description:
      'تعديل رابط مختصر يملكه العضو: وجهته أو رمزه أو تاريخ انتهائه أو كلمة المرور. الرمز الحالي مطلوب، وكل حقل يُترك فارغاً يبقى كما هو.',
    schema: UpdateLinkArgs,
    async run(args, context) {
      const input = UpdateLinkArgs.parse(args);
      return mcpAnswer(
        await updateLinkHandler(
          {
            code: input.code,
            ...(input.new_code ? { new_code: input.new_code } : {}),
            ...(input.url ? { url: input.url } : {}),
            ...('expires_at' in input ? { expires_at: input.expires_at } : {}),
            ...('password' in input ? { password: input.password } : {}),
            format: 'json',
          },
          mcpContext(context, 'linksnap.write')
        ),
        'لم أعدّل الرابط المختصر.'
      );
    },
  },
  {
    name: 'delete_link',
    kind: 'write',
    product: 'linksnap',
    tier: 3,
    description:
      'حذف رابط مختصر يملكه العضو برمزه. لا يُنفَّذ داخل الجولة؛ تُعرض بطاقة تسمّي الرمز، ولا يُحذف إلا بعد تأكيد العضو.',
    schema: DeleteLinkArgs,
    async run(args, context) {
      const input = DeleteLinkArgs.parse(args);
      return mcpAnswer(
        await deleteLinkHandler(
          { code: input.code, format: 'json' },
          mcpContext(context, 'linksnap.write')
        ),
        'لم أحذف الرابط المختصر.'
      );
    },
  },
  {
    name: 'create_note',
    kind: 'write',
    product: 'notes',
    tier: 1,
    description:
      'إنشاء ملاحظة جديدة بنصّها كما كتبه العضو. السطر الأول هو اسمها الذي يظهر في القائمة. تُعرض بطاقة بالنصّ قبل الحفظ.',
    schema: CreateNoteArgs,
    async run(args, context) {
      const input = CreateNoteArgs.parse(args);
      const service = depsOf(context).notes.createService(context.supabase);
      const id = crypto.randomUUID();
      // The same slot check the notes route applies to a first write (ADR-0075).
      const existing = await service.getNote(context.userId, id);
      if (!existing || existing.deletedAt) {
        await depsOf(context).plans.createPlanGate().cap(context.userId, OWNED_ITEMS.notes);
      }
      await service.saveNote(
        context.userId,
        id,
        { body: normalizeNoteBody(input.body), deletedAt: null },
        { clientId: id }
      );
      return { note_id: id, name: noteName(input.body), body: input.body };
    },
  },
  {
    name: 'update_note',
    kind: 'write',
    product: 'notes',
    tier: 1,
    description:
      'تعديل نصّ ملاحظة قائمة بمعرّفها، مع الإبقاء على اسمها إن بقي أول سطر كما هو. لا تُنشأ ملاحظة جديدة إن كان المعرّف غير موجود.',
    schema: UpdateNoteArgs,
    async run(args, context) {
      const input = UpdateNoteArgs.parse(args);
      const service = depsOf(context).notes.createService(context.supabase);
      const existing = await service.getNote(context.userId, input.id);
      if (!existing || existing.deletedAt !== null) {
        return { error: 'لم أجد هذه الملاحظة' };
      }
      await service.saveNote(
        context.userId,
        input.id,
        { body: normalizeNoteBody(input.body) },
        { clientId: existing.clientId }
      );
      return { note_id: input.id, name: noteName(input.body) };
    },
  },
  {
    name: 'delete_note',
    kind: 'write',
    product: 'notes',
    tier: 3,
    description:
      'حذف ملاحظة يملكها العضو بمعرّفها واسمها كما يظهر في القائمة. لا يُنفَّذ داخل الجولة؛ تُعرض بطاقة تسمّي الملاحظة، ولا تُحذف إلا بعد تأكيد العضو.',
    schema: DeleteNoteArgs,
    async run(args, context) {
      const input = DeleteNoteArgs.parse(args);
      const service = depsOf(context).notes.createService(context.supabase);
      const existing = await service.getNote(context.userId, input.id);
      if (!existing || existing.deletedAt !== null) {
        return { error: 'لم أجد هذه الملاحظة' };
      }
      // The name on the card is a typed target: it must name this very row.
      const names = [noteName(existing.body), noteName(existing.body, 1_000)].map((name) =>
        name.trim().toLocaleLowerCase()
      );
      if (!names.includes(input.name.trim().toLocaleLowerCase())) {
        return { error: 'اسم الملاحظة غير مطابق' };
      }
      await service.deleteNote(context.userId, input.id);
      return { note_id: input.id, name: input.name };
    },
  },
  {
    name: 'list_specialists',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'دليل المتخصصين: بلا وسيط يعرض الأقسام وعدد المتخصصين في كل قسم، وبوسيط division يعرض متخصصي ذلك القسم بأسمائهم ووصفهم. استخدمه حين يحتاج السؤال خبرة أضيق من العامة، ثم حمّل المتخصص المناسب.',
    schema: ListSpecialistsArgs,
    async run(args) {
      const input = ListSpecialistsArgs.parse(args);
      return listAgencySkills(input.division);
    },
  },
  {
    name: 'load_specialist',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'تحميل تعليمات متخصص من الدليل بمعرّفه، لتتبعها في بقية الجواب. خذه من قائمة المرشّحين التي تصل مع السؤال أو من list_specialists، ولا تخترع معرّفاً، ولا تحمّل أكثر من متخصص واحد في الجولة.',
    schema: LoadSpecialistArgs,
    maxResultChars: 20_000,
    async run(args) {
      const input = LoadSpecialistArgs.parse(args);
      return loadAgencySkill(input.id);
    },
  },
  {
    name: 'search_web',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'البحث في الويب عن معلومة ليست في بياناتنا ولا في معرفتك، أو تتغيّر بمرور الوقت، أو يطلب العضو مصدرها. اكتب استعلاماً قصيراً بلغة السؤال، ولا تكتب فيه أي معلومة شخصية عن العضو. قدّم بيانات العضو وأدواتنا على البحث، واستشهد بما تقرأه برقم المصدر بين قوسين.',
    schema: SearchWebArgs,
    maxResultChars: 6_500,
    async run(args, context) {
      const input = SearchWebArgs.parse(args);
      if (!context.searchWeb) throw new Error(WEB_SEARCH_UNAVAILABLE);
      let result: WebSearchResult;
      try {
        result = await context.searchWeb(input.query);
      } catch (error) {
        // The model is owed one sentence, never a vendor's status code or an
        // English network error it would then narrate to the member. The
        // operator still gets the reason in the log.
        logger.warn('Web search tool failed', {
          kind: error instanceof WebSearchError ? error.kind : 'unexpected',
          error: String(error),
        });
        throw new Error(WEB_SEARCH_UNAVAILABLE, { cause: error });
      }
      return {
        // The full sources go back with the evidence: the card on the message
        // needs the URL and the date the model does not. They are small beside
        // the text, and one array is the one truth for both readers.
        sources: result.sources,
        evidence: result.evidence,
        ...(result.sources.length === 0 ? { note: 'لم أجد نتيجة في الويب لهذا الاستعلام.' } : {}),
      };
    },
  },
  {
    name: 'read_url',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'قراءة صفحة رابط أرسله العضو أو ذكره في سؤاله. استخدمها حين يطلب العضو تلخيص رابط أو معرفة ما فيه، ولا تستخدمها للبحث العام أو لتخمين رابط لم يذكره العضو. مرّر الرابط كما هو وسؤال العضو، ولا تكتب في السؤال معلومة شخصية عنه.',
    schema: ReadUrlArgs,
    async run(args, context) {
      const input = ReadUrlArgs.parse(args);
      if (!context.readUrl) throw new Error(URL_EXTRACT_UNAVAILABLE);
      let result: WebSearchResult;
      try {
        result = await context.readUrl(input.url, input.question);
      } catch (error) {
        logger.warn('URL read tool failed', {
          kind: error instanceof WebSearchError ? error.kind : 'unexpected',
          error: String(error),
        });
        throw new Error(URL_EXTRACT_UNAVAILABLE, { cause: error });
      }
      return {
        sources: result.sources,
        evidence: result.evidence,
        ...(result.sources.length === 0 ? { note: 'لم أستطع قراءة محتوى هذا الرابط.' } : {}),
      };
    },
  },
  {
    name: 'render_visual',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'ارسم مخططاً أو ملصقاً أو رسماً توضيحياً باستخدام SVG ثابت. استخدمها حين يطلب العضو صورة توضيحية أو مخططاً أو ملصقاً فيه نص عربي. اكتب SVG بسيطاً بدون سكربتات أو صور خارجية؛ الصفحة تحوّله إلى صورة تعرض في المحادثة. لطلب حركة قصيرة أضف animation بمعرّفات العناصر نفسها، وبمدة لا تزيد على ست ثوانٍ.',
    schema: VisualRenderSpecSchema,
    async run(args) {
      const input = VisualRenderSpecSchema.parse(args);
      const svg = sanitizeVisualSvg(input.svg);
      if (!svg) throw new Error(VISUAL_UNAVAILABLE);
      // A motion track may only name an element the sanitizer actually kept;
      // every other whitelist rule already lives in the sanitizer.
      let animation = input.animation;
      if (animation) {
        const ids = svgElementIds(svg);
        const tracks = animation.tracks.filter((track) => ids.has(track.id));
        if (tracks.length === 0) throw new Error(VISUAL_UNAVAILABLE);
        animation = { ...animation, tracks };
      }
      return { visual: { ...input, svg, ...(animation ? { animation } : {}) } };
    },
  },
  {
    name: 'find_app_tools',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'البحث في أدوات التطبيقات التي ربطها العضو. استخدمها حين يطلب شيئاً من تطبيق خارجي ولم تجد أداته بين أدواتك؛ تعيد أسماء الأدوات المطابقة لتستدعيها في الخطوة التالية.',
    schema: FindAppToolsArgs,
    async run(args, context) {
      const input = FindAppToolsArgs.parse(args);
      if (!context.findAppTools) return { tools: [] };
      return { tools: await context.findAppTools(input.query) };
    },
  },
  {
    name: 'get_screen_context',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description:
      'حالة الشاشة التي يسأل منها العضو، كما وصلت من صفحته مع سؤاله. الحالة التي في أول المحادثة هي الأصل؛ استخدمها حين تحتاج تفصيلاً لم يعد أمامك فيه، ولا تسألي العضو أين هو.',
    schema: NoArgs,
    async run(_args, context) {
      // No snapshot, no answer: the tool is not declared without one, so this
      // is a caller that asked anyway rather than a page with nothing to say.
      if (!context.screen) return { screen: null, updatedAt: null };
      return screenContextAnswer(context.screen);
    },
  },
  // --- the MCP store -------------------------------------------------------
  // The apps sheet's marketplace tab, from the thread (#1436). Reads answer
  // with names and counts only: no token, key, credential or consent code ever
  // enters a tool result or a proposal. A consent is started here and finished
  // by the member in their own browser — `complete` is never a tool (ADR-0180).
  {
    name: 'list_apps',
    kind: 'read',
    product: 'mcp-store',
    tier: 0,
    description:
      'التطبيقات المرتبطة بحساب العضو، باسم كل تطبيق وعدد أدواته. استخدمها حين يسأل ما التطبيقات المتصلة أو كم أداة لكل تطبيق. تُعيد الأسماء والأعداد فقط، بلا رموز أو بيانات اعتماد.',
    suggestedAsk: 'ما التطبيقات المرتبطة بحسابي؟',
    suggestedAskWhen: 'connected-app',
    schema: NoArgs,
    async run(_args, context) {
      const connections = await depsOf(context).mcp.createConnectionService().list(context.userId);
      return {
        apps: connections.map((connection) => ({
          name: storeAppName(connection),
          tool_count: connection.toolCount,
        })),
        total: connections.length,
      };
    },
  },
  {
    name: 'list_app_tools',
    kind: 'read',
    product: 'mcp-store',
    tier: 0,
    description:
      'أدوات تطبيق مرتبط بحساب العضو، باسم كل أداة ووصفها ونوعها قراءة أم كتابة. استخدمها حين يسأل ماذا يستطيع تطبيق مرتبط أن يفعل. تُعيد أوصافاً فقط، بلا رموز أو بيانات اعتماد.',
    schema: StoreAppArgs,
    async run(args, context) {
      const input = StoreAppArgs.parse(args);
      const found = await storeConnectionNamed(context, input.name);
      if ('error' in found) return found;
      const catalog = await depsOf(context).mcp.createAppToolsService().catalog(context.userId);
      return {
        app: storeAppName(found.connection),
        tools: catalog
          .filter((tool) => tool.connectionId === found.connection.id)
          .map((tool) => ({
            name: tool.toolName,
            description: tool.description,
            read_only: tool.readOnly,
          })),
      };
    },
  },
  {
    name: 'connect_app',
    kind: 'write',
    product: 'mcp-store',
    tier: 2,
    description:
      'بدء ربط تطبيق من المتجر بالاسم المعروض فيه أو باسمه المعتمد. تُعيد صفحة الموافقة التي يفتحها العضو بنفسه، ولا تُكمل الربط ولا تطلب رمز الموافقة نيابةً عنه، ولا تحمل مفتاحاً أو بيانات اعتماد. تُعرض بطاقة تسمّي التطبيق ولا تُنفَّذ إلا بعد تأكيد العضو.',
    schema: StoreAppArgs,
    async run(args, context) {
      const input = StoreAppArgs.parse(args);
      const registryName = await storeRegistryName(context, input.name);
      if (!registryName) return { error: 'لم أجد تطبيقاً بهذا الاسم في المتجر.' };
      // `start` only: the redirect, the code and the token exchange belong to
      // the member's browser and the callback, never to a tool call.
      const started = await depsOf(context)
        .mcp.createConnectService()
        .start({
          userId: context.userId,
          registryName,
          redirectUri: depsOf(context).mcp.callbackUrl(),
        });
      return {
        app: input.name,
        ...(started.kind === 'authorize'
          ? { consent_url: started.authorizeUrl }
          : { connected: true, connection_id: started.connectionId }),
      };
    },
  },
  {
    name: 'disconnect_app',
    kind: 'write',
    product: 'mcp-store',
    tier: 2,
    description:
      'إيقاف تطبيق مرتبط بحساب العضو دون حذفه، فيبقى في «تطبيقاتنا» ويمكن إعادة تفعيله من صفحته. لا يمسّ بيانات الاعتماد المخزّنة. تُعرض بطاقة تسمّي التطبيق ولا تُنفَّذ إلا بعد تأكيد العضو.',
    schema: StoreAppArgs,
    async run(args, context) {
      const input = StoreAppArgs.parse(args);
      const found = await storeConnectionNamed(context, input.name);
      if ('error' in found) return found;
      await depsOf(context)
        .mcp.createConnectionService()
        .update(context.userId, found.connection.id, {
          enabled: false,
        });
      return { app: storeAppName(found.connection), enabled: false };
    },
  },
  {
    name: 'revoke_app',
    kind: 'write',
    product: 'mcp-store',
    tier: 3,
    description:
      'إلغاء ربط تطبيق نهائياً وسحب صلاحيته عند مزوّده، مع حذف بيانات الربط محلياً. إجراء مدمّر لا رجوع فيه؛ بطاقته تسمّي التطبيق، ويجب أن يطابق الاسم المكتوب اسم التطبيق المعروض بالضبط. استخدم «فصل التطبيق» حين يريد العضو إيقافه فقط.',
    schema: StoreAppArgs,
    async run(args, context) {
      const input = StoreAppArgs.parse(args);
      const found = await storeConnectionNamed(context, input.name);
      if ('error' in found) return found;
      const shown = storeAppName(found.connection);
      // The typed target of a tier-3 card (ADR-0180, decision 5): the name the
      // member confirms must be the very app that will be removed.
      if (input.name.toLocaleLowerCase() !== shown.toLocaleLowerCase()) {
        return { error: 'اسم التطبيق غير مطابق.' };
      }
      await depsOf(context)
        .mcp.createConnectionService()
        .disconnect(context.userId, found.connection.id);
      return { app: shown, revoked: true };
    },
  },
  // --- the inbound MCP clients ---------------------------------------------
  // The apps sheet's third tab, from the thread (#1437). The list is the very
  // one that tab draws, read through the same service; the revoke is the same
  // disconnect the tab's button calls. No hand creates a grant, changes a
  // scope, or returns a token, a refresh token or a client secret.
  {
    name: 'list_inbound_clients',
    kind: 'read',
    product: 'mcp-store',
    tier: 0,
    description:
      'العملاء الذين يمنحهم العضو صلاحية الوصول إلى حسابه عبر خادمنا، باسم كل عميل ونطاقاته وآخر استخدام له. استخدمها حين يسأل من المتصل بحسابه أو ما الصلاحيات الممنوحة. تُعيد الأسماء والنطاقات والأوقات فقط، بلا رموز أو بيانات اعتماد.',
    schema: NoArgs,
    async run(_args, context) {
      const apps = await depsOf(context).mcp.createConnectedAppService().list(context.userId);
      return {
        clients: apps.map((app) => ({
          name: app.clientName,
          scopes: app.scopes ?? [],
          last_used_at: app.lastUsedAt,
          connected_at: app.connectedAt,
        })),
        total: apps.length,
      };
    },
  },
  {
    name: 'revoke_inbound_client',
    kind: 'write',
    product: 'mcp-store',
    tier: 3,
    description:
      'سحب صلاحية عميل متصل بحساب العضو نهائياً، فيصبح أي طلب جديد منه مرفوضاً. إجراء مدمّر لا رجوع فيه؛ بطاقته تسمّي العميل، ويجب أن يطابق الاسم المكتوب الاسم المعروض بالضبط. استخدمها لسحب صلاحية عميل وارد، لا لإيقاف تطبيق من المتجر.',
    schema: InboundClientArgs,
    async run(args, context) {
      const input = InboundClientArgs.parse(args);
      const found = await inboundClientNamed(context, input.name);
      if ('error' in found) return found;
      const shown = found.app.clientName;
      if (!shown) return { error: 'هذا العميل بلا اسم، فلا يمكن سحب صلاحيته بالاسم.' };
      // The typed target of a tier-3 card (ADR-0180, decision 5): the name the
      // member confirms must be the very client whose grant will be revoked.
      if (input.name.toLocaleLowerCase() !== shown.toLocaleLowerCase()) {
        return { error: 'اسم العميل غير مطابق.' };
      }
      await depsOf(context)
        .mcp.createConnectedAppService()
        .disconnect(context.userId, found.app.clientId);
      return { client: shown, revoked: true };
    },
  },
  // --- admin ---------------------------------------------------------------
  // Last and narrow (ADR-0183, decision 7; ADR-0180, decision 10). A read is
  // tier 0 because the admin already performs it in the console; a decision is
  // tier 2 because it is an internal moderation act and can never be granted.
  {
    name: 'admin_list_members',
    kind: 'read',
    product: 'admin',
    capabilityName: 'list_members',
    tier: 0,
    description:
      'البحث عن الأعضاء باسمهم أو بريدهم، مع حالة كل عضو المخفيّة (المحجوب عن القوائم). أداة إشراف لا تُعلن إلا لمشرف.',
    schema: AdminListMembersArgs,
    async run(args, context) {
      await assertAdminAtExecution(context);
      const input = AdminListMembersArgs.parse(args);
      return depsOf(context)
        .users.createAdminService()
        .list(input.search ?? '', input.limit);
    },
  },
  {
    name: 'admin_list_reports',
    kind: 'read',
    product: 'admin',
    capabilityName: 'list_reports',
    tier: 0,
    description:
      'بلاغات المحادثات في طابور المراجعة، مع اللقطة المجمّدة لكل بلاغ. أداة إشراف لا تُعلن إلا لمشرف.',
    schema: AdminListReportsArgs,
    async run(args, context) {
      await assertAdminAtExecution(context);
      const input = AdminListReportsArgs.parse(args);
      return depsOf(context)
        .chatReports.createAdminService()
        .list((input.status ?? null) as ChatReportStatus | null);
    },
  },
  {
    name: 'admin_decide_report',
    kind: 'write',
    product: 'admin',
    capabilityName: 'decide_report',
    tier: 2,
    description:
      'تسجيل قرار على بلاغ محادثة: تمت مراجعته أو استُبعد. أداة إشراف لا تُعلن إلا لمشرف، ولا يمكن منحها.',
    schema: AdminDecideReportArgs,
    async run(args, context) {
      await assertAdminAtExecution(context);
      const input = AdminDecideReportArgs.parse(args);
      return depsOf(context).chatReports.createAdminService().decide(input.id, input.status);
    },
  },
  // --- coding agent (ADR-0219) ----------------------------------------------
  // Control-plane hands only: no execution primitive is declared here. A task,
  // its status, its diffs and the member's decision on one step — the approvals
  // are tier 2, never grantable, and their card names the step (ADR-0180).
  {
    name: 'start_coding_task',
    kind: 'write',
    product: 'assistant',
    tier: 2,
    description: 'بدء مهمة برمجية على مستودع مرتبط؛ تُعرض كبطاقة موافقة ولا يمكن منحها.',
    schema: StartCodingTaskArgs,
    async describe(args, context) {
      const coding = codingService(context);
      const parsed = StartCodingTaskArgs.safeParse(args);
      // The card's facts are always the server's: an unresolved preview answers
      // with empty fields, so a value the model wrote can never be drawn as the
      // repository or the cap (#2016).
      const blank = {
        repo: '',
        branch: '',
        runnerMinutes: undefined,
        tasksUsed: undefined,
        tasksCap: undefined,
      };
      if (!coding || !parsed.success) return blank;
      try {
        const preview = await coding.previewTask(context.userId, {
          workspaceId: parsed.data.workspaceId,
          baseBranch: parsed.data.baseBranch,
        });
        return {
          repo: preview.repos.join('، '),
          branch: preview.baseBranch,
          runnerMinutes: preview.runnerMinutes,
          tasksUsed: preview.tasksUsed,
          tasksCap: preview.tasksCap,
        };
      } catch (error) {
        // A card that cannot name its repository still has to draw: the
        // confirmation re-reads the same workspace and refuses there.
        logger.warn('Coding task preview could not be resolved', { error: String(error) });
        return blank;
      }
    },
    async run(args, context) {
      const coding = codingService(context);
      if (!coding) return CODING_TOOLS_UNAVAILABLE;
      const meter = await coding.taskMeter(context.userId);
      // A specialist may only hand code to the plane when the member has a
      // GitHub installation (ADR-0219 decision 2, #2016): without one there is
      // no workspace, no token and no branch to hand back.
      if (!meter.connected) throw new Error(CODING_GITHUB_REQUIRED);
      const task = await coding.createTask(context.userId, StartCodingTaskArgs.parse(args));
      return { taskId: task.id, status: task.status, branch: task.branch };
    },
  },
  {
    name: 'coding_task_status',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description: 'حالة مهمة برمجية واحدة، أو آخر المهام إن لم يُحدَّد معرّف.',
    schema: CodingTaskStatusArgs,
    async run(args, context) {
      const coding = codingService(context);
      if (!coding) return CODING_TOOLS_UNAVAILABLE;
      const { taskId } = CodingTaskStatusArgs.parse(args);
      if (taskId) return coding.getTask(context.userId, taskId);
      const page = await coding.listTasks(context.userId, { limit: 50 });
      return page.tasks;
    },
  },
  {
    name: 'coding_task_diff',
    kind: 'read',
    product: 'assistant',
    tier: 0,
    description: 'فروق خطوات مهمة برمجية، أو فروق خطوة واحدة إن حُدِّدت.',
    schema: CodingTaskDiffArgs,
    async run(args, context) {
      const coding = codingService(context);
      if (!coding) return CODING_TOOLS_UNAVAILABLE;
      const { taskId, stepId } = CodingTaskDiffArgs.parse(args);
      const task = await coding.getTask(context.userId, taskId);
      // The task DTO carries its steps and their diffs; no execution primitive
      // and no second read path is added to the chat side (ADR-0219).
      const steps = stepId ? task.steps.filter((step) => step.id === stepId) : task.steps;
      return steps.map(({ id, kind, status, summary, diff }) => ({
        id,
        kind,
        status,
        summary,
        diff,
      }));
    },
  },
  {
    name: 'approve_coding_step',
    kind: 'write',
    product: 'assistant',
    tier: 2,
    description: 'الموافقة على خطوة مقترحة في مهمة برمجية؛ بطاقة دائماً، تُسمّي الخطوة.',
    schema: CodingStepDecisionArgs,
    async run(args, context) {
      const coding = codingService(context);
      if (!coding) return CODING_TOOLS_UNAVAILABLE;
      const { taskId, stepId } = CodingStepDecisionArgs.parse(args);
      return coding.decideStep(context.userId, taskId, stepId, { decision: 'approve' });
    },
  },
  {
    name: 'reject_coding_step',
    kind: 'write',
    product: 'assistant',
    tier: 2,
    description: 'رفض خطوة مقترحة في مهمة برمجية؛ بطاقة دائماً، تُسمّي الخطوة.',
    schema: CodingStepDecisionArgs,
    async run(args, context) {
      const coding = codingService(context);
      if (!coding) return CODING_TOOLS_UNAVAILABLE;
      const { taskId, stepId } = CodingStepDecisionArgs.parse(args);
      return coding.decideStep(context.userId, taskId, stepId, { decision: 'reject' });
    },
  },
];

const byName = new Map<string, ChatAgentTool>(tools.map((tool) => [tool.name, tool]));

export function chatAgentTool(name: string): ChatAgentTool | null {
  return byName.get(name) ?? null;
}

/**
 * The declarations alone, with no bundle bound. For readers that only ask what
 * exists — the capability registry and its report — never to run a tool.
 */
export function chatAgentToolDeclarations(): readonly ChatAgentTool[] {
  return tools;
}

/**
 * The catalogue the turn runs. The bundle is bound here, once, so every tool
 * reaches the product services through the container's wiring rather than
 * choosing a client at each call site (#1804). `chatAgentTool(name)` stays the
 * metadata lookup for callers that only read a declaration; a caller that runs
 * one of its tools supplies the bundle on the context.
 */
export function chatAgentTools(deps: ChatAgentToolsDeps): readonly ChatAgentTool[] {
  return tools.map((tool) => ({
    ...tool,
    run: (args, context) => tool.run(args, { ...context, deps }),
    // The card's server-resolved facts need the same bundle the run does (#2016):
    // one binding, so a propose path cannot reach a half-wired tool.
    ...(tool.describe
      ? {
          describe: (args: Record<string, unknown>, context: ChatAgentToolContext) =>
            tool.describe!(args, { ...context, deps }),
        }
      : {}),
  }));
}

/** What the provider is sent: the OpenAI-compatible function declarations. */
export function chatAgentToolDefinitions(): Array<{
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}> {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: toJsonSchema(tool.schema),
    },
  }));
}

/**
 * The first-party declarations a turn carries.
 *
 * Three are conditional, for the same reason: a tool that promises something
 * the turn does not have is an invitation to waste a round.
 *
 * `find_app_tools` needs a connected app, because a member with no app has
 * nothing to find. `get_screen_context` needs the snapshot the request brought
 * (ADR-0181, decision 7): a client with no eyes — an older tab, an opted-out
 * surface, the admin area — is a turn where the tool would answer "nothing"
 * after costing a round. `search_web` and `read_url` need a vendor key
 * (ADR-0206, ADR-0214): a deployment without one declares no web at all. The admin entries need the
 * turn to be an admin's own (ADR-0180, decision 10), and every other tool is
 * always declared.
 */
export function chatAgentToolDefinitionsForTurn(input: {
  hasApps: boolean;
  hasScreen: boolean;
  hasWebSearch: boolean;
  hasUrlExtract: boolean;
  isAdmin: boolean;
}): ReturnType<typeof chatAgentToolDefinitions> {
  return chatAgentToolDefinitions().filter((definition) => {
    const name = definition.function.name;
    if (name === 'find_app_tools') return input.hasApps;
    if (name === 'get_screen_context') return input.hasScreen;
    if (name === 'search_web') return input.hasWebSearch;
    if (name === 'read_url') return input.hasUrlExtract;
    if (chatAgentToolIsAdmin(name)) return input.isAdmin;
    return true;
  });
}

/**
 * Zod's own JSON Schema. A schema Zod cannot express is answered with an empty
 * object rather than taking the whole turn down — the confirm step validates
 * the arguments again, so nothing unsafe rides on this shape.
 */
function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  try {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(schema, {
      io: 'input',
      unrepresentable: 'any',
    }) as Record<string, unknown> & { $schema?: string };
    // `$schema` is metadata for a validator, not part of a declaration: strict
    // compatibility layers refuse a function that carries it.
    return parameters;
  } catch {
    return { type: 'object', properties: {}, additionalProperties: false };
  }
}
