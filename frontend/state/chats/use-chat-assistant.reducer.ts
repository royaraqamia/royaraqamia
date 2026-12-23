import type { ChatAgentAllowance, ChatAgentPhase, ChatMessage } from '@/shared/contracts/chat';
import type { VoiceText } from '@/shared/contracts/assistant-identity-constants';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import type { WebSource } from '@/shared/contracts/web-search';
import { withStoredMessage, type PendingTurn } from './pending-turn';

/**
 * The assistant's composer during one turn (ADR-0113, #817).
 *
 * A turn is a lifecycle, not a set of flags: it starts by clearing what the
 * previous one said, follows the server's genuine phase frames, and settles
 * into either a failure (keeping the question for retry) or a clean answer.
 * The client never renders partial text: `delta` frames are server-side replay
 * detail, and the stored message is what appears in the thread.
 *
 * `phase` is the one line a header draws (ADR-0173). It starts null because a
 * queued turn is not thinking yet; the first server `phase` frame says whether
 * the model is actually thinking, typing or running a named tool.
 */
export interface ChatAssistantTurn {
  /** False when the deployment has no provider key: the thread reads, nothing sends. */
  available: boolean;
  /** The two meters, or `null` until the first read answers. */
  allowance: ChatAgentAllowance | null;
  isStreaming: boolean;
  /** What the assistant is genuinely doing now, or null when nothing is asserted. */
  phase: ChatAgentPhase | null;
  /** This turn's own record of what it read or proposed, in the member's words. */
  toolsUsed: string[];
  /**
   * What the web search read for this answer (ADR-0206). Kept for the turn's
   * final refresh; the stored row carries the same array.
   */
  sources: WebSource[];
  /** Generated files the turn produced so far, painted before the stored row. */
  media: ChatMedia[];
  /**
   * The question as the thread draws it (#1541). It appears on the press and
   * stays until the thread's own read carries the stored row, so the member
   * never watches their words sit in a field waiting for the answer.
   */
  pending: PendingTurn | null;
  error: string | null;
}

export type ChatAssistantAction =
  | { type: 'assistantLoaded'; available: boolean; allowance: ChatAgentAllowance | null }
  | { type: 'turnStarted'; pending: PendingTurn }
  /**
   * Rejoining a turn the server already owns (#2743): the local turn state
   * clears and follows the replay, but there is no local question bubble to paint.
   */
  | { type: 'turnResumed' }
  /** The server's own phase frame (thinking or typing), or a tool lifecycle. */
  | { type: 'phaseSeen'; phase: ChatAgentPhase }
  /** Offline: a cached live phase is not a fact from the server any more. */
  | { type: 'phaseCleared' }
  | { type: 'questionStored'; message: ChatMessage }
  | { type: 'toolStarted'; name: string; activity: VoiceText }
  | { type: 'toolFinished' }
  | { type: 'toolUsed'; label: string }
  | { type: 'sourcesSeen'; sources: WebSource[] }
  | { type: 'mediaSeen'; media: ChatMedia[] }
  | { type: 'proposalSeen' }
  | { type: 'pendingDismissed' }
  | { type: 'turnSettled'; failure: string | null; stopped?: boolean };

export function chatAssistantInitialState(): ChatAssistantTurn {
  return {
    available: true,
    allowance: null,
    isStreaming: false,
    phase: null,
    toolsUsed: [],
    sources: [],
    media: [],
    pending: null,
    error: null,
  };
}

export function chatAssistantReducer(
  state: ChatAssistantTurn,
  action: ChatAssistantAction
): ChatAssistantTurn {
  switch (action.type) {
    case 'assistantLoaded':
      return { ...state, available: action.available, allowance: action.allowance };

    case 'turnStarted':
      return {
        ...state,
        isStreaming: true,
        phase: null,
        toolsUsed: [],
        sources: [],
        media: [],
        pending: action.pending,
        error: null,
      };

    case 'turnResumed':
      // The stored question is already the thread's line, so the composer only
      // rejoins the answer and follows its real phase frames.
      return {
        ...state,
        isStreaming: true,
        phase: null,
        toolsUsed: [],
        sources: [],
        media: [],
        pending: null,
        error: null,
      };

    case 'phaseSeen':
      return { ...state, phase: action.phase };

    case 'phaseCleared':
      return { ...state, phase: null };

    case 'questionStored':
      return {
        ...state,
        pending: state.pending ? withStoredMessage(state.pending, action.message) : state.pending,
      };

    case 'toolStarted':
      return {
        ...state,
        phase: { kind: 'tool', name: action.name, activity: action.activity },
      };

    case 'toolFinished':
      // The tool returned and the model is deciding its next move.
      return { ...state, phase: { kind: 'thinking' } };

    case 'toolUsed':
      // Provenance is what the answer *used*: a failed read produced nothing to
      // cite, and the answer's own refusal already says what went wrong.
      return { ...state, toolsUsed: [...state.toolsUsed, action.label] };

    case 'sourcesSeen':
      return { ...state, sources: action.sources };

    case 'mediaSeen':
      return { ...state, media: action.media };

    case 'proposalSeen':
      // The card is the proposal's own record; provenance is what the answer
      // read, so a write waiting for the member is not listed as "used".
      return { ...state, phase: { kind: 'proposal' } };

    case 'pendingDismissed':
      return { ...state, pending: null };

    case 'turnSettled':
      // A question the server never stored stays as the member's line, with a
      // retry; one it did store is the thread's, and the next read replaces it.
      return {
        ...state,
        isStreaming: false,
        phase: null,
        pending:
          action.failure && state.pending && !state.pending.stored
            ? { ...state.pending, status: 'failed' }
            : state.pending,
        error: action.failure,
      };
  }
}
