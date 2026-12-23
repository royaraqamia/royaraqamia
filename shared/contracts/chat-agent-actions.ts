import { CHAT_AGENT_ACTION_STATUSES, CHAT_AGENT_TOOL_NAMES } from './chat-agent-actions-constants';
export * from './chat-agent-actions-constants';
/**
 * What the assistant proposed, and how the thread words it (ADR-0113, #818).
 *
 * The row is written by the server and resolved by the member's own request;
 * both clients draw it, so the words live here rather than in either of them
 * (ADR-0098's reasoning, one layer before the app port of #819).
 */

import { z } from 'zod';
import type { VoiceText } from './assistant-identity-constants';

export type ChatAgentActionStatus = (typeof CHAT_AGENT_ACTION_STATUSES)[number];

/**
 * The wire shapes (#1182). The row above is what the site's services pass around;
 * these are the same fields as a schema, so the app decodes one contract instead
 * of retyping its names in Kotlin (ADR-0098). `args` carries whatever the tool
 * accepted, so it is an open object — the app reads the sentence the server
 * already wrote into the message rather than re-deriving it from the arguments.
 */
export const ChatAgentActionStatusSchema = z.enum(CHAT_AGENT_ACTION_STATUSES);

/**
 * An object whose keys belong to the tool that was proposed, not to this card.
 * The one optional field keeps the generated Kotlin class constructible; every
 * other key is read by the site and ignored by the app, which draws the sentence
 * the server already wrote into the message.
 */
const OpaqueArgumentsSchema = z.object({ opaque: z.string().optional() }).passthrough();

export const ChatAgentActionSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  messageId: z.string(),
  tool: z.string(),
  args: OpaqueArgumentsSchema,
  appName: z.string().nullable().optional(),
  status: ChatAgentActionStatusSchema,
  result: z.object({ error: z.string().optional() }).passthrough().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
  resolvedBy: z.string().nullable(),
});

/** The answer to a confirm or a reject: the settled row, or the refusal. */
export const ChatAgentActionResponseSchema = z.object({
  success: z.boolean(),
  action: ChatAgentActionSchema.optional(),
  error: z.string().optional(),
});

/** The audit row: which tool, which arguments, who resolved it, what it answered. */
export interface ChatAgentAction {
  id: string;
  conversationId: string;
  /** The assistant's line the proposal is drawn under. */
  messageId: string;
  /**
   * The tool: a name from `CHAT_AGENT_TOOL_NAMES`, or `app:<connectionId>:<tool>`
   * for a tool of an app we do not own (ADR-0155, decision 11).
   */
  tool: string;
  args: Record<string, unknown>;
  /**
   * The app a remote tool belongs to, as the member named it.
   *
   * Resolved when the card is read, not when it is written, so a rename updates
   * the history and a disconnected app leaves a card that still reads. `null`
   * means the connection is gone; a first-party tool has no app at all.
   */
  appName?: string | null;
  status: ChatAgentActionStatus;
  /** The service's answer for an applied action, or the reason it was refused. */
  result: Record<string, unknown> | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export type ChatAgentToolName = (typeof CHAT_AGENT_TOOL_NAMES)[number];

/**
 * `read` runs inside the turn and its answer reaches the model. `write` never
 * runs there: it is drawn as a proposal and runs when the member confirms.
 */
export type ChatAgentToolKind = 'read' | 'write';

export interface ChatAgentToolInfo {
  kind: ChatAgentToolKind;
  /** What the card calls the tool, in the member's language. */
  label: string;
  /**
   * What the header says while the tool runs (ADR-0173): present tense, because
   * a phase line describes now. Arabic does not conjugate a gerund mechanically,
   * so the two forms are two strings, not one derived from the other.
   */
  activity: VoiceText;
}
