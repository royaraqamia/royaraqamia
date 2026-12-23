import {
  ASSISTANT_DEFAULT_VOICE,
  type AssistantVoice,
} from '@/shared/contracts/assistant-identity-constants';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';
import type { ChatAgentPhase } from '@/shared/contracts/chat';

/**
 * The assistant's phase in the chats list's and thread header's words (ADR-0173).
 *
 * The copy source is the panel's, because the panel is the reference component
 * that renders every one of these strings; this function only chooses which of
 * them a phase draws. A tool's line is the server's own present-tense activity
 * in the thread's assistant voice, so the site and the app cannot word it
 * differently. A queued turn has no phase and therefore no line: the queue is
 * infrastructure, not something the model is doing.
 */
export function assistantPhaseText(
  phase: ChatAgentPhase | null,
  voice: AssistantVoice = ASSISTANT_DEFAULT_VOICE
): string | null {
  switch (phase?.kind) {
    case 'thinking':
      return voice === 'masculine'
        ? ASSISTANT_PANEL_COPY.thinkingMasculine
        : ASSISTANT_PANEL_COPY.thinkingFeminine;
    case 'typing':
      return voice === 'masculine'
        ? ASSISTANT_PANEL_COPY.typingMasculine
        : ASSISTANT_PANEL_COPY.typingFeminine;
    case 'tool':
      return `${phase.activity[voice]}...`;
    case 'proposal':
      return ASSISTANT_PANEL_COPY.needsYou;
    default:
      return null;
  }
}
