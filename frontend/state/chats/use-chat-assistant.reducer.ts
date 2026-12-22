import type { ChatAgentAllowance, ChatAgentPhase, ChatMessage } from '@/shared/contracts/chat';
import type { ChatMedia } from '@/shared/contracts/chat-media';
import type { WebSource } from '@/shared/contracts/web-search';
import { withStoredMessage, type PendingTurn } from './pending-turn';

/**
 * The assistant's composer during one turn (ADR-0113, #817).
 *
 * A turn is a lifecycle, not a set of flags: it starts by clearing what the
 * previous one said, grows as the stream arrives, and settles into either a
 * failure (keeping whatever the member had already read) or a clean answer. The
 * hook used to write five of these at once at the start and three at the end.
 *
 * `phase` is the one line a header draws (ADR-0173). It is derived here, from
 * the frames themselves, so neither client has to guess "is it typing?" from an
 * empty string — a turn that has not spoken yet is thinking, not idle.
 */
export interface ChatAssistantTurn {
  /** False when the deployment has no provider key: the thread reads, nothing sends. */
  available: boolean;
  /** The two meters, or `null` until the first read answers. */
  allowance: ChatAgentAllowance | null;
  isStreaming: boolean;
  /** What the assistant is doing now, or null when no turn is running. */
  phase: ChatAgentPhase | null;
  /** The answer as it is written, then dropped once the stored message arrives. */
  streamingText: string;
  /** What had already arrived when a turn failed — the member read it, so it stays. */
  interrupted: string;
  /** This turn's own record of what it read or proposed, in the member's words. */
  toolsUsed: string[];
  /**
   * What the web search read for this answer (ADR-0206). The card draws it
   * while the answer streams, and the stored row carries the same array.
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
   * clears and streams, but there is no local question bubble to paint.
   */
  | { type: 'turnResumed' }
  /** The server's own phase frame (waiting with a band, or running). */
  | { type: 'phaseSeen'; phase: ChatAgentPhase }
  | { type: 'questionStored'; message: ChatMessage }
  | { type: 'delta'; text: string }
  | { type: 'toolStarted'; activity: string }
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
    streamingText: '',
    interrupted: '',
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
        phase: { kind: 'thinking' },
        streamingText: '',
        interrupted: '',
        toolsUsed: [],
        sources: [],
        media: [],
        pending: action.pending,
        error: null,
      };

    case 'turnResumed':
      // The stored question is already the thread's line, so the composer only
      // rejoins the answer: clear the previous turn and show it streaming.
      return {
        ...state,
        isStreaming: true,
        phase: { kind: 'thinking' },
        streamingText: '',
        interrupted: '',
        toolsUsed: [],
        sources: [],
        media: [],
        pending: null,
        error: null,
      };

    case 'phaseSeen':
      return { ...state, phase: action.phase };

    case 'questionStored':
      return {
        ...state,
        pending: state.pending ? withStoredMessage(state.pending, action.message) : state.pending,
      };

    case 'delta':
      // The first token turns "thinking" into "writing"; a later token after a
      // tool returns does the same, because the model is speaking again.
      return {
        ...state,
        phase: action.text ? { kind: 'writing' } : state.phase,
        streamingText: state.streamingText + action.text,
      };

    case 'toolStarted':
      return { ...state, phase: { kind: 'tool', label: action.activity } };

    case 'toolFinished':
      // The model is deciding again once the tool returns; the next token turns
      // this to writing, and a proposal turns it to its own phase.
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
      // A turn that failed after writing something keeps that text: dropping it
      // made the error read as if the whole answer never existed. A question the
      // server never stored stays as the member's line, with a retry; one it did
      // store is the thread's, and the next read replaces it.
      return {
        ...state,
        isStreaming: false,
        phase: null,
        streamingText: '',
        interrupted:
          (action.failure || action.stopped) && state.streamingText.trim()
            ? state.streamingText
            : state.interrupted,
        pending:
          action.failure && state.pending && !state.pending.stored
            ? { ...state.pending, status: 'failed' }
            : state.pending,
        error: action.failure,
      };
  }
}
