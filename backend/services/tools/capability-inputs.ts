import { z } from 'zod';

import { CERT_CODE_REGEX } from '@/shared/contracts/certificate-code';
import { MemberClockSchema } from '@/shared/contracts/agent-tasks';
import { POST_COMMENT_MAX_LENGTH, PostSlugSchema } from '@/shared/contracts/community';
import { ProfileBioSchema, ProfileNameSchema } from '@/shared/contracts/users';
import { SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY } from '@/backend/services/spendtrack/spendtrack-expense-dialog-copy';

/**
 * The shared input contracts for every capability both doors declare
 * (ADR-0183, issue #2574).
 *
 * A dual-door capability used to carry two hand-written Zod schemas — one in
 * `chat-agent-tools.ts`, one in `backend/services/mcp/tools/*.ts` — and the two
 * had already drifted on limits, required fields and argument validation.
 * This module is the single owner of those constraints. A door declares only
 * how its wire shape is named (`category_id` on MCP, `category` on the turn)
 * and any transport or confirmation field that door alone needs; the validated
 * domain values come from the one canonical schema here.
 *
 * `assertCapabilitySchemaParity` is what `npm run check:tools` runs against the
 * live registry so a one-sided constraint change fails instead of shipping.
 */

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

export const ResponseFormatSchema = z
  .enum(['markdown', 'json'])
  .default('markdown')
  .describe("Output format: 'markdown' for human-readable or 'json' for machine-readable");

// ---------------------------------------------------------------------------
// Shared field primitives. Every constraint a dual-door capability applies
// lives here, once.
// ---------------------------------------------------------------------------

const PageLimit = z
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE_SIZE)
  .describe(`Results per page (default ${DEFAULT_PAGE_SIZE})`);
const Offset = z.number().int().min(0).describe('0-based offset for pagination');

const ISODate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة YYYY-MM-DD');
const Month = z.string().regex(/^\d{4}-\d{2}$/, 'الشهر بصيغة YYYY-MM');
const EntityId = z.string().trim().min(1).max(80);

const Amount = z.number().positive('المبلغ غير صالح').max(1_000_000_000, 'المبلغ كبير جداً');
const CategoryRef = z
  .string()
  .trim()
  .min(1, SPENDTRACK_EXPENSE_DIALOG_SERVER_COPY.categoryRequired)
  .max(50, 'اسم التصنيف طويل جداً');
const ExpenseDescription = z.string().trim().min(1, 'الوصف مطلوب').max(200, 'الوصف طويل جداً');
const CurrencyCode = z.string().trim().length(3, 'العملة ثلاثة أحرف');
const ColorHex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'اللون بصيغة #RRGGBB');

const HabitName = z.string().trim().min(1, 'اسم العادة مطلوب').max(80, 'اسم العادة طويل جداً');
const HabitId = z.string().trim().min(1, 'معرّف العادة مطلوب').max(80);
const HabitFrequency = z.enum(['daily', 'weekly']);
const HabitTarget = z.number().int().positive();
const TargetPeriod = z.enum(['week', 'month']);
const ReminderTime = MemberClockSchema;

const LinkCode = z
  .string()
  .trim()
  .min(3, 'رمز الرابط قصير جداً')
  .max(16, 'رمز الرابط طويل جداً')
  .regex(/^[A-Za-z0-9_-]+$/, 'رمز الرابط غير صالح');
const LinkUrl = z.string().trim().url('الرابط غير صالح').max(2_000, 'الرابط طويل جداً');
const LinkPassword = z.string().min(1, 'كلمة المرور مطلوبة').max(200, 'كلمة المرور طويلة جداً');

const PostStatus = z.enum(['draft', 'published', 'scheduled']).nullish();
const CommentCursor = z.string().max(200);
const CommentBody = z
  .string()
  .trim()
  .min(1, 'اكتب تعليقاً أولاً.')
  .max(POST_COMMENT_MAX_LENGTH, `الحدّ الأقصى ${POST_COMMENT_MAX_LENGTH} حرفًا.`);
const DeleteExpenseName = z.string().trim().min(1, 'وصف المصروف مطلوب').max(200);

const ProfileAvatarUrl = z.string().url('رابط صورة غير صالح').nullable().optional();
const CertificateCode = z.string().trim().regex(CERT_CODE_REGEX, 'رمز شهادة غير صالح');

const paginationShape = {
  limit: PageLimit.optional(),
  offset: Offset.optional(),
};

const mcpFormat = { format: ResponseFormatSchema };
const mcpPaginationDefaults = { limit: DEFAULT_PAGE_SIZE, offset: 0 };

const mcpOnlyFormat = { extra: mcpFormat };

const atLeastOneOfIdOrSlug = (value: Record<string, unknown>, ctx: z.RefinementCtx) => {
  if (value.id === undefined && value.slug === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: [],
      message: 'Provide either "id" (own post) or "slug" (published post).',
    });
  }
};

type Door = 'agent' | 'mcp';

type CapabilitySchema = z.ZodType<Record<string, any>, any>;

interface DoorAdapter {
  /** Canonical field key -> the name this door's wire schema uses. */
  rename?: Record<string, string>;
  /** Extra wire-only fields this door alone carries (transport/confirmation). */
  extra?: Record<string, z.ZodTypeAny>;
  /** Transport-applied defaults for canonical fields on this door. */
  defaults?: Record<string, unknown>;
}

interface DoorContract {
  id: string;
  shape: Record<string, z.ZodTypeAny>;
  agent: DoorAdapter;
  mcp: DoorAdapter;
  agentSchema: CapabilitySchema;
  mcpSchema: CapabilitySchema;
}

type ContractCheck = (value: Record<string, unknown>, ctx: z.RefinementCtx) => void;

const contracts = new Map<string, DoorContract>();

function buildDoorSchema(
  shape: Record<string, z.ZodTypeAny>,
  adapter: DoorAdapter,
  check?: ContractCheck
): CapabilitySchema {
  const wireShape: Record<string, z.ZodTypeAny> = {};
  const rename = adapter.rename ?? {};
  const defaults = adapter.defaults ?? {};

  for (const [key, fieldSchema] of Object.entries(shape)) {
    const wireKey = rename[key] ?? key;
    const defaultValue = defaults[key];
    wireShape[wireKey] =
      defaultValue === undefined ? fieldSchema : fieldSchema.default(defaultValue);
  }
  for (const [key, extraSchema] of Object.entries(adapter.extra ?? {})) {
    wireShape[key] = extraSchema;
  }

  const objectSchema = z.strictObject(wireShape);
  return (check
    ? objectSchema.superRefine(check as never)
    : objectSchema) as unknown as CapabilitySchema;
}

interface ContractOptions {
  agent?: DoorAdapter;
  mcp?: DoorAdapter;
  check?: ContractCheck;
}

function register(
  id: string,
  shape: Record<string, z.ZodTypeAny>,
  options: ContractOptions = {}
): DoorContract {
  const agent = options.agent ?? {};
  const mcp = options.mcp ?? {};
  const contract: DoorContract = {
    id,
    shape,
    agent,
    mcp,
    agentSchema: buildDoorSchema(shape, agent, options.check),
    mcpSchema: buildDoorSchema(shape, mcp, options.check),
  };
  contracts.set(id, contract);
  return contract;
}

// ---------------------------------------------------------------------------
// The contracts, one per dual-door capability id.
// ---------------------------------------------------------------------------

// linksnap
const listLinks = register('linksnap.list_links', paginationShape, {
  mcp: {
    rename: { limit: 'page_size' },
    defaults: mcpPaginationDefaults,
    extra: mcpFormat,
  },
});
export const ListLinksAgentSchema = listLinks.agentSchema;
export const ListLinksMcpSchema = listLinks.mcpSchema;

const getAnalytics = register('linksnap.get_analytics', {
  code: LinkCode,
  days: z
    .number()
    .int()
    .min(1)
    .max(366)
    .optional()
    .describe('Number of days to look back (default: all time)'),
});
export const GetAnalyticsAgentSchema = getAnalytics.agentSchema;
export const GetAnalyticsMcpSchema = getAnalytics.mcpSchema;

const createLink = register(
  'linksnap.create_link',
  {
    url: LinkUrl,
    code: LinkCode.optional(),
    expires_at: z.string().datetime().optional(),
    password: LinkPassword.optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const CreateLinkAgentSchema = createLink.agentSchema;
export const CreateLinkMcpSchema = createLink.mcpSchema;

const updateLink = register(
  'linksnap.update_link',
  {
    code: LinkCode,
    new_code: LinkCode.optional(),
    url: LinkUrl.optional(),
    expires_at: z.string().datetime().nullable().optional(),
    password: LinkPassword.nullable().optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const UpdateLinkAgentSchema = updateLink.agentSchema;
export const UpdateLinkMcpSchema = updateLink.mcpSchema;

const deleteLink = register('linksnap.delete_link', { code: LinkCode }, { mcp: mcpOnlyFormat });
export const DeleteLinkAgentSchema = deleteLink.agentSchema;
export const DeleteLinkMcpSchema = deleteLink.mcpSchema;

// habitflow
const listHabits = register('habitflow.list_habits', paginationShape, {
  mcp: {
    rename: { limit: 'page_size' },
    defaults: mcpPaginationDefaults,
    extra: mcpFormat,
  },
});
export const ListHabitsAgentSchema = listHabits.agentSchema;
export const ListHabitsMcpSchema = listHabits.mcpSchema;

const getLogs = register(
  'habitflow.get_logs',
  {
    start: ISODate,
    end: ISODate,
    ...paginationShape,
  },
  {
    mcp: {
      rename: { limit: 'page_size' },
      defaults: mcpPaginationDefaults,
      extra: mcpFormat,
    },
  }
);
export const GetLogsAgentSchema = getLogs.agentSchema;
export const GetLogsMcpSchema = getLogs.mcpSchema;

const createHabit = register(
  'habitflow.create_habit',
  {
    name: HabitName,
    frequency: HabitFrequency.optional(),
    target: HabitTarget.optional(),
    target_period: TargetPeriod.optional(),
    reminder_time: ReminderTime.optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const CreateHabitAgentSchema = createHabit.agentSchema;
export const CreateHabitMcpSchema = createHabit.mcpSchema;

const updateHabit = register(
  'habitflow.update_habit',
  {
    id: HabitId,
    name: HabitName.optional(),
    frequency: HabitFrequency.optional(),
    target: HabitTarget.nullable().optional(),
    target_period: TargetPeriod.nullable().optional(),
    reminder_time: ReminderTime.nullable().optional(),
    archived: z.boolean().optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const UpdateHabitAgentSchema = updateHabit.agentSchema;
export const UpdateHabitMcpSchema = updateHabit.mcpSchema;

const toggleLog = register(
  'habitflow.toggle_log',
  {
    habit_id: HabitId,
    date: ISODate,
    completed: z.boolean(),
  },
  { mcp: mcpOnlyFormat }
);
export const ToggleLogAgentSchema = toggleLog.agentSchema;
export const ToggleLogMcpSchema = toggleLog.mcpSchema;

const deleteHabit = register(
  'habitflow.delete_habit',
  { id: HabitId },
  {
    // The turn's confirmation card names the habit it will archive; the
    // handler never forwards this target to the service.
    agent: { extra: { name: HabitName } },
    mcp: mcpOnlyFormat,
  }
);
export const DeleteHabitAgentSchema = deleteHabit.agentSchema;
export const DeleteHabitMcpSchema = deleteHabit.mcpSchema;

// spendtrack
const listTransactions = register(
  'spendtrack.list_transactions',
  {
    start: ISODate.optional(),
    end: ISODate.optional(),
    search: z.string().trim().min(1).max(100).optional(),
    ...paginationShape,
  },
  {
    mcp: {
      rename: { limit: 'page_size' },
      defaults: mcpPaginationDefaults,
      extra: mcpFormat,
    },
  }
);
export const ListTransactionsAgentSchema = listTransactions.agentSchema;
export const ListTransactionsMcpSchema = listTransactions.mcpSchema;

const getSummary = register(
  'spendtrack.get_summary',
  { month: Month.optional() },
  { mcp: mcpOnlyFormat }
);
export const GetSummaryAgentSchema = getSummary.agentSchema;
export const GetSummaryMcpSchema = getSummary.mcpSchema;

const listCategories = register('spendtrack.list_categories', {}, { mcp: mcpOnlyFormat });
export const ListCategoriesAgentSchema = listCategories.agentSchema;
export const ListCategoriesMcpSchema = listCategories.mcpSchema;

const listBudgets = register(
  'spendtrack.list_budgets',
  { month: Month.optional() },
  { mcp: mcpOnlyFormat }
);
export const ListBudgetsAgentSchema = listBudgets.agentSchema;
export const ListBudgetsMcpSchema = listBudgets.mcpSchema;

const createExpense = register(
  'spendtrack.create_expense',
  {
    amount: Amount,
    category: CategoryRef,
    description: ExpenseDescription.optional(),
    currency: CurrencyCode.optional(),
    date: ISODate.optional(),
  },
  {
    mcp: {
      rename: { category: 'category_id' },
      extra: mcpFormat,
    },
  }
);
export const CreateExpenseAgentSchema = createExpense.agentSchema;
export const CreateExpenseMcpSchema = createExpense.mcpSchema;

const updateExpense = register(
  'spendtrack.update_expense',
  {
    id: EntityId,
    amount: Amount.optional(),
    category: CategoryRef.optional(),
    date: ISODate.optional(),
    description: ExpenseDescription.nullable().optional(),
    currency: CurrencyCode.nullable().optional(),
  },
  {
    agent: { rename: { id: 'expense_id' } },
    mcp: {
      rename: { category: 'category_id' },
      extra: mcpFormat,
    },
  }
);
export const UpdateExpenseAgentSchema = updateExpense.agentSchema;
export const UpdateExpenseMcpSchema = updateExpense.mcpSchema;

const deleteExpense = register(
  'spendtrack.delete_expense',
  { id: EntityId },
  {
    // The turn's card names the expense by its description and checks it
    // against the row; MCP deletes by id alone.
    agent: {
      rename: { id: 'expense_id' },
      extra: { name: DeleteExpenseName },
    },
    mcp: mcpOnlyFormat,
  }
);
export const DeleteExpenseAgentSchema = deleteExpense.agentSchema;
export const DeleteExpenseMcpSchema = deleteExpense.mcpSchema;

const setBudget = register(
  'spendtrack.set_budget',
  {
    month: Month.optional(),
    amount: Amount,
    category: CategoryRef.optional(),
  },
  {
    mcp: {
      rename: { category: 'category_id' },
      extra: mcpFormat,
    },
  }
);
export const SetBudgetAgentSchema = setBudget.agentSchema;
export const SetBudgetMcpSchema = setBudget.mcpSchema;

const createCategory = register(
  'spendtrack.create_category',
  {
    name: z.string().trim().min(1, 'اسم التصنيف مطلوب').max(50, 'اسم التصنيف طويلاً جداً'),
    color_hex: ColorHex.optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const CreateCategoryAgentSchema = createCategory.agentSchema;
export const CreateCategoryMcpSchema = createCategory.mcpSchema;

// community
const listPosts = register(
  'community.list_posts',
  {
    status: PostStatus,
    ...paginationShape,
  },
  {
    mcp: {
      rename: { limit: 'page_size' },
      defaults: mcpPaginationDefaults,
      extra: mcpFormat,
    },
  }
);
export const ListPostsAgentSchema = listPosts.agentSchema;
export const ListPostsMcpSchema = listPosts.mcpSchema;

const getPost = register(
  'community.get_post',
  {
    id: EntityId.optional(),
    slug: PostSlugSchema.optional(),
  },
  { mcp: mcpOnlyFormat, check: atLeastOneOfIdOrSlug }
);
export const GetPostAgentSchema = getPost.agentSchema;
export const GetPostMcpSchema = getPost.mcpSchema;

const listComments = register(
  'community.list_comments',
  {
    slug: PostSlugSchema,
    cursor: CommentCursor.optional(),
  },
  { mcp: mcpOnlyFormat }
);
export const ListCommentsAgentSchema = listComments.agentSchema;
export const ListCommentsMcpSchema = listComments.mcpSchema;

const unpublishPost = register(
  'community.unpublish_post',
  { id: EntityId },
  {
    agent: { extra: { slug: PostSlugSchema.optional() } },
    mcp: mcpOnlyFormat,
  }
);
export const UnpublishPostAgentSchema = unpublishPost.agentSchema;
export const UnpublishPostMcpSchema = unpublishPost.mcpSchema;

const deletePost = register(
  'community.delete_post',
  { id: EntityId },
  {
    agent: { extra: { slug: PostSlugSchema.optional() } },
    mcp: mcpOnlyFormat,
  }
);
export const DeletePostAgentSchema = deletePost.agentSchema;
export const DeletePostMcpSchema = deletePost.mcpSchema;

const setLike = register(
  'community.set_like',
  {
    slug: PostSlugSchema,
    liked: z.boolean(),
  },
  { mcp: mcpOnlyFormat }
);
export const SetLikeAgentSchema = setLike.agentSchema;
export const SetLikeMcpSchema = setLike.mcpSchema;

const createComment = register(
  'community.create_comment',
  {
    slug: PostSlugSchema,
    body: CommentBody,
  },
  { mcp: mcpOnlyFormat }
);
export const CreateCommentAgentSchema = createComment.agentSchema;
export const CreateCommentMcpSchema = createComment.mcpSchema;

const editComment = register(
  'community.edit_comment',
  {
    id: EntityId,
    body: CommentBody,
  },
  { mcp: mcpOnlyFormat }
);
export const EditCommentAgentSchema = editComment.agentSchema;
export const EditCommentMcpSchema = editComment.mcpSchema;

const deleteComment = register(
  'community.delete_comment',
  { id: EntityId },
  {
    // The turn's card names the comment by its text; the handler forwards only id.
    agent: { extra: { body: CommentBody } },
    mcp: mcpOnlyFormat,
  }
);
export const DeleteCommentAgentSchema = deleteComment.agentSchema;
export const DeleteCommentMcpSchema = deleteComment.mcpSchema;

// account
const getProfile = register('account.get', {}, { mcp: mcpOnlyFormat });
export const GetProfileAgentSchema = getProfile.agentSchema;
export const GetProfileMcpSchema = getProfile.mcpSchema;

const updateProfile = register(
  'account.update',
  {
    name: ProfileNameSchema.nullable().optional(),
    bio: ProfileBioSchema.nullable().optional(),
    avatar_url: ProfileAvatarUrl,
  },
  { mcp: mcpOnlyFormat }
);
export const UpdateProfileAgentSchema = updateProfile.agentSchema;
export const UpdateProfileMcpSchema = updateProfile.mcpSchema;

// certificates
const listMineCertificates = register('certificates.list_mine', {}, { mcp: mcpOnlyFormat });
export const ListMineCertificatesAgentSchema = listMineCertificates.agentSchema;
export const ListMineCertificatesMcpSchema = listMineCertificates.mcpSchema;

const getCertificate = register('certificates.get', { id: EntityId }, { mcp: mcpOnlyFormat });
export const GetCertificateAgentSchema = getCertificate.agentSchema;
export const GetCertificateMcpSchema = getCertificate.mcpSchema;

const verifyCertificate = register(
  'certificates.verify',
  { code: CertificateCode },
  { mcp: mcpOnlyFormat }
);
export const VerifyCertificateAgentSchema = verifyCertificate.agentSchema;
export const VerifyCertificateMcpSchema = verifyCertificate.mcpSchema;

// ---------------------------------------------------------------------------
// Registry helpers and the parity gate.
// ---------------------------------------------------------------------------

export function capabilityInputSchemaFor(id: string, door: Door): CapabilitySchema | undefined {
  const contract = contracts.get(id);
  if (!contract) return undefined;
  return door === 'agent' ? contract.agentSchema : contract.mcpSchema;
}

export function dualDoorCapabilityIds(): string[] {
  return [...contracts.keys()];
}

export interface CapabilitySchemaEntry {
  id: string;
  schema?: z.ZodTypeAny;
}

function jsonSchemaOf(schema: z.ZodTypeAny): Record<string, unknown> {
  const generated = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  const { $schema: _schema, ...rest } = generated;
  return rest;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sorted((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function withoutDefaults(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDefaults);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'default') continue;
      out[key] = withoutDefaults(child);
    }
    return out;
  }
  return value;
}

function canonicalProjection(contract: DoorContract, door: Door, schema: z.ZodTypeAny): unknown {
  const json = jsonSchemaOf(schema) as {
    type?: unknown;
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: unknown;
  };
  const adapter = contract[door];
  const extras = new Set(Object.keys(adapter.extra ?? {}));
  const reverse = new Map(
    Object.entries(adapter.rename ?? {}).map(([canonical, wire]) => [wire, canonical])
  );

  const properties: Record<string, unknown> = {};
  for (const [wire, property] of Object.entries(json.properties ?? {})) {
    if (extras.has(wire)) continue;
    properties[reverse.get(wire) ?? wire] = withoutDefaults(property);
  }
  const required = (json.required ?? [])
    .filter((key) => !extras.has(key))
    .map((key) => reverse.get(key) ?? key)
    .sort();

  return sorted({
    type: json.type,
    properties,
    required,
    additionalProperties: json.additionalProperties,
  });
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * The cross-door schema gate `npm run check:tools` runs. Every dual-door
 * capability must match its shared contract on both doors, and the two doors
 * must project to the same canonical property/constraint shape.
 */
export function assertCapabilitySchemaParity(
  agent: readonly CapabilitySchemaEntry[],
  mcp: readonly CapabilitySchemaEntry[]
): string[] {
  const errors: string[] = [];
  const mcpById = new Map(mcp.map((entry) => [entry.id, entry]));
  const agentById = new Map(agent.map((entry) => [entry.id, entry]));

  for (const id of contracts.keys()) {
    if (!agentById.has(id) || !mcpById.has(id)) {
      errors.push(`${id} has a shared input contract but is not declared on both doors`);
    }
  }

  for (const agentEntry of agent) {
    const mcpEntry = mcpById.get(agentEntry.id);
    if (!mcpEntry) continue;
    const contract = contracts.get(agentEntry.id);
    if (!contract) {
      errors.push(
        `${agentEntry.id} projects to both doors but has no shared input contract in capability-inputs.ts`
      );
      continue;
    }
    if (!agentEntry.schema) {
      errors.push(`${agentEntry.id} has no input schema on the turn door`);
      continue;
    }
    if (!mcpEntry.schema) {
      errors.push(`${agentEntry.id} has no input schema on the MCP door`);
      continue;
    }

    const agentActual = stableJson(sorted(jsonSchemaOf(agentEntry.schema)));
    const agentExpected = stableJson(sorted(jsonSchemaOf(contract.agentSchema)));
    if (agentActual !== agentExpected) {
      errors.push(`${agentEntry.id} turn input schema differs from its shared contract`);
    }

    const mcpActual = stableJson(sorted(jsonSchemaOf(mcpEntry.schema)));
    const mcpExpected = stableJson(sorted(jsonSchemaOf(contract.mcpSchema)));
    if (mcpActual !== mcpExpected) {
      errors.push(`${agentEntry.id} MCP input schema differs from its shared contract`);
    }

    const agentProjection = stableJson(canonicalProjection(contract, 'agent', agentEntry.schema));
    const mcpProjection = stableJson(canonicalProjection(contract, 'mcp', mcpEntry.schema));
    if (agentProjection !== mcpProjection) {
      errors.push(
        `${agentEntry.id} is validated differently on the two doors: ` +
          `turn=${agentProjection} mcp=${mcpProjection}`
      );
    }
  }

  return errors;
}
