import { z } from 'zod';

import { ChatAgentActionStatusSchema } from '@/shared/contracts/chat-agent-actions';

import {
  AGENT_AUDIT_CAUSES,
  AGENT_AUDIT_OUTCOMES,
  AGENT_AUDIT_PRODUCTS,
} from './agent-action-audit-constants';
export * from './agent-action-audit-constants';
/**
 * The audit trail a member can read (ADR-0180 consequences, #1439).
 *
 * One projection for the site and the app: the row is the answer, not the
 * arguments. The sentence is built from the arguments on the server with the
 * same helper the thread uses, so a credential can never be copied into a
 * second store — the existing audit row already bounds what goes in.
 */

export type AgentAuditOutcomeFilter = (typeof AGENT_AUDIT_OUTCOMES)[number];

export type AgentAuditProductFilter = (typeof AGENT_AUDIT_PRODUCTS)[number];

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
