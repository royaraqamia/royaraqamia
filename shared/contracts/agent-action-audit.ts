import { z } from 'zod';

import {
  appToolParts,
  CHAT_AGENT_ACTION_STATUSES,
  ChatAgentActionStatusSchema,
  chatAgentActionSentence,
  type ChatAgentActionStatus,
} from '@/shared/contracts/chat-agent-actions';

/**
 * The audit trail a member can read (ADR-0180 consequences, #1439).
 *
 * One projection for the site and the app: the row is the answer, not the
 * arguments. The sentence is built from the arguments on the server with the
 * same helper the thread uses, so a credential can never be copied into a
 * second store — the existing audit row already bounds what goes in.
 */

/** `all` is the page's default; the rest are the audit's own statuses. */
export const AGENT_AUDIT_OUTCOMES = ['all', ...CHAT_AGENT_ACTION_STATUSES] as const;
export type AgentAuditOutcomeFilter = (typeof AGENT_AUDIT_OUTCOMES)[number];

/**
 * The filter values mirror the tool registry's owners. The registry itself is
 * server-side; `npm run check:parity`-style drift is pinned by the projection
 * test, which compares this list with `PRODUCTS`.
 */
export const AGENT_AUDIT_PRODUCTS = [
  'all',
  'assistant',
  'news',
  'rates',
  'scan',
  'quran',
  'athkar',
  'linksnap',
  'habitflow',
  'spendtrack',
  'notes',
  'community',
  'account',
  'certificates',
  'consultations',
  'training',
  'client-work',
  'mcp-store',
  'admin',
] as const;
export type AgentAuditProductFilter = (typeof AGENT_AUDIT_PRODUCTS)[number];

/**
 * Why the action happened. A tap is the member's confirmation; a grant is the
 * trust they gave earlier; a proposal has not been answered yet; a refusal was
 * answered with "no".
 */
export const AGENT_AUDIT_CAUSES = ['proposed', 'tap', 'grant', 'refused'] as const;
export const AgentAuditCauseSchema = z.enum(AGENT_AUDIT_CAUSES);
export type AgentAuditCause = (typeof AGENT_AUDIT_CAUSES)[number];

export const AgentActionAuditRowSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  /** The registry owner, `mcp-store` for a remote app, or `assistant`. */
  product: z.string(),
  outcome: ChatAgentActionStatusSchema,
  cause: AgentAuditCauseSchema,
  /** What ran, in the member's language. */
  sentence: z.string(),
  /** What the tool answered, or why it refused. Empty until it is resolved. */
  answer: z.string(),
  /** A remote app's current name as the member named it; null at first party. */
  appName: z.string().nullable(),
  /** A remote app whose connection is gone. */
  appGone: z.boolean(),
});

export type AgentActionAuditRow = z.infer<typeof AgentActionAuditRowSchema>;

export const AgentActionAuditListResultSchema = z.object({
  success: z.boolean(),
  rows: z.array(AgentActionAuditRowSchema).optional(),
  /** Opaque keyset cursor, sent back byte for byte. Null means the last page. */
  nextCursor: z.string().nullable().optional(),
  error: z.string().optional(),
});

export type AgentActionAuditListResult = z.infer<typeof AgentActionAuditListResultSchema>;

/** The cause is carried by the row, not inferred from its wording by a client. */
export function agentAuditCause(
  status: ChatAgentActionStatus,
  grantId: string | null
): AgentAuditCause {
  if (status === 'proposed' || status === 'confirmed') return 'proposed';
  if (status === 'rejected') return 'refused';
  return grantId ? 'grant' : 'tap';
}

const ANSWER_MAX = 160;

function bounded(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, ANSWER_MAX);
}

/**
 * The answer the page may show. `confirmation` is the sentence the tool itself
 * wrote for the member; `message` and `summary` are the two other safe plain
 * fields a result uses. The raw `result` object is never rendered: it is the
 * tool's own shape, and a future tool may put a secret in it.
 */
export function agentAuditAnswer(
  status: ChatAgentActionStatus,
  result: Record<string, unknown> | null
): string {
  if (status === 'failed') return bounded(result?.error) || 'لم ينجح الإجراء.';
  if (status === 'proposed' || status === 'confirmed' || status === 'rejected') return '';
  const safe = bounded(result?.confirmation ?? result?.message ?? result?.summary);
  if (safe) return safe;
  return status === 'undone' ? 'تم التراجع عن التأثير.' : 'تم التنفيذ.';
}

/** The row's sentence, with the app named at read time or marked as gone. */
export function agentAuditSentence(
  tool: string,
  args: Record<string, unknown>,
  appName: string | null
): string {
  return chatAgentActionSentence(tool, args, appName);
}

/** A remote row whose connection could not be named says so, rather than guessing. */
export function agentAuditAppGone(tool: string, appName: string | null): boolean {
  return appToolParts(tool) !== null && appName === null;
}

/** The copy is shared: the app reads the same words when it draws this list. */
export const AGENT_AUDIT_CAUSE_COPY: Record<AgentAuditCause, string> = {
  proposed: 'بانتظار تأكيدك',
  tap: 'بعد تأكيدك',
  grant: 'بإذن سابق',
  refused: 'مرفوض',
};

export const AGENT_AUDIT_OUTCOME_COPY: Record<ChatAgentActionStatus, string> = {
  proposed: 'مقترح',
  confirmed: 'مؤكد',
  rejected: 'مرفوض',
  applied: 'نُفّذ',
  failed: 'فشل',
  undone: 'تم التراجع',
};

export const AGENT_AUDIT_PRODUCT_COPY: Record<string, string> = {
  all: 'الكل',
  assistant: 'المساعد',
  news: 'الأخبار',
  rates: 'الأسعار',
  scan: 'المسح',
  quran: 'القرآن',
  athkar: 'الأذكار',
  linksnap: 'الروابط',
  habitflow: 'العادات',
  spendtrack: 'المصروفات',
  notes: 'الملاحظات',
  community: 'المجتمع',
  account: 'الحساب',
  certificates: 'الشهادات',
  consultations: 'الاستشارات',
  training: 'التدريب',
  'client-work': 'أعمال العملاء',
  'mcp-store': 'التطبيقات',
  admin: 'الإدارة',
};
