import { describe, expect, it } from 'vitest';

import { assistantPhaseText } from '@/frontend/ui/chats/assistant-phase';
import { ASSISTANT_PANEL_COPY } from '@/frontend/ui/assistant/assistant-panel-copy';

/**
 * The list and the thread header draw the same branches the panel does
 * (ADR-0173). The copy is one generated source, so this pins the sentence each
 * phase draws — and the assistant's voice — in one place.
 */
describe('assistantPhaseText', () => {
  it('draws each phase in the shared copy, agreeing with the voice', () => {
    expect(assistantPhaseText({ kind: 'thinking' })).toBe(ASSISTANT_PANEL_COPY.thinkingFeminine);
    expect(assistantPhaseText({ kind: 'thinking' }, 'masculine')).toBe(
      ASSISTANT_PANEL_COPY.thinkingMasculine
    );
    expect(assistantPhaseText({ kind: 'typing' })).toBe(ASSISTANT_PANEL_COPY.typingFeminine);
    expect(assistantPhaseText({ kind: 'typing' }, 'masculine')).toBe(
      ASSISTANT_PANEL_COPY.typingMasculine
    );
    expect(assistantPhaseText({ kind: 'proposal' })).toBe(ASSISTANT_PANEL_COPY.needsYou);
  });

  it('never draws a queue-waiting line', () => {
    expect(assistantPhaseText(null)).toBeNull();
  });

  it('draws a tool’s own activity in the assistant voice', () => {
    const activity = { feminine: 'تبحث في الويب', masculine: 'يبحث في الويب' };
    expect(assistantPhaseText({ kind: 'tool', name: 'search_web', activity })).toBe(
      'تبحث في الويب...'
    );
    expect(assistantPhaseText({ kind: 'tool', name: 'search_web', activity }, 'masculine')).toBe(
      'يبحث في الويب...'
    );
  });
});
