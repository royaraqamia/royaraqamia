import { describe, expect, it } from 'vitest';
import type { ChatAgentAllowance } from '@/shared/contracts/chat';
import { createPendingTurn } from '@/frontend/state/chats/pending-turn';
import {
  chatAssistantInitialState,
  chatAssistantReducer,
  type ChatAssistantTurn,
} from '@/frontend/state/chats/use-chat-assistant.reducer';

const ALLOWANCE = { remaining: 3, limit: 10 } as unknown as ChatAgentAllowance;
const PENDING = createPendingTurn('c-1', 'سؤال', []);
const ACTIVITY = { feminine: 'تقرأ شهاداتك', masculine: 'يقرأ شهاداتك' };

function stateOf(patch: Partial<ChatAssistantTurn> = {}): ChatAssistantTurn {
  return { ...chatAssistantInitialState(), ...patch };
}

describe('chatAssistantInitialState', () => {
  it('starts available, idle, with nothing said yet', () => {
    expect(chatAssistantInitialState()).toEqual({
      available: true,
      allowance: null,
      isStreaming: false,
      phase: null,
      toolsUsed: [],
      sources: [],
      media: [],
      pending: null,
      error: null,
    });
  });
});

describe('reading the meters', () => {
  it('lands availability and the allowance together', () => {
    expect(
      chatAssistantReducer(stateOf(), {
        type: 'assistantLoaded',
        available: false,
        allowance: ALLOWANCE,
      })
    ).toMatchObject({ available: false, allowance: ALLOWANCE });
  });
});

describe('a turn', () => {
  it('starts clean, whatever the previous one left behind', () => {
    const state = chatAssistantReducer(
      stateOf({ phase: { kind: 'typing' }, toolsUsed: ['أداة'], error: 'خطأ' }),
      { type: 'turnStarted', pending: PENDING }
    );

    expect(state).toMatchObject({
      isStreaming: true,
      phase: null,
      toolsUsed: [],
      error: null,
    });
  });

  it('records what the turn read', () => {
    const withTool = chatAssistantReducer(stateOf({ isStreaming: true }), {
      type: 'toolUsed',
      label: 'قرأ التقرير',
    });
    expect(withTool.toolsUsed).toEqual(['قرأ التقرير']);
  });

  it('settles clean and clears the live phase', () => {
    const state = chatAssistantReducer(stateOf({ isStreaming: true, phase: { kind: 'typing' } }), {
      type: 'turnSettled',
      failure: null,
    });

    expect(state).toMatchObject({ isStreaming: false, phase: null, error: null });
  });

  it('keeps the failure sentence when a turn fails', () => {
    const state = chatAssistantReducer(stateOf({ isStreaming: true, phase: { kind: 'typing' } }), {
      type: 'turnSettled',
      failure: 'انقطع الاتصال',
    });

    expect(state).toMatchObject({
      isStreaming: false,
      phase: null,
      error: 'انقطع الاتصال',
    });
  });
});

describe('the question bubble', () => {
  it('appears when the turn starts and takes the stored row the server hands back', () => {
    const started = chatAssistantReducer(stateOf(), { type: 'turnStarted', pending: PENDING });
    expect(started.pending?.message.id).toBe(PENDING.message.id);
    expect(started.pending?.stored).toBe(false);

    const stored = {
      ...PENDING.message,
      id: 'message-1',
      body: 'سؤال',
    };
    const confirmed = chatAssistantReducer(started, { type: 'questionStored', message: stored });

    expect(confirmed.pending?.stored).toBe(true);
    expect(confirmed.pending?.message.id).toBe('message-1');
  });

  it('stays retryable only when the server never wrote it', () => {
    const started = chatAssistantReducer(stateOf(), { type: 'turnStarted', pending: PENDING });
    const failed = chatAssistantReducer(started, { type: 'turnSettled', failure: 'انقطع' });

    expect(failed.pending?.status).toBe('failed');

    const stored = chatAssistantReducer(
      chatAssistantReducer(started, {
        type: 'questionStored',
        message: { ...PENDING.message, id: 'message-1' },
      }),
      { type: 'turnSettled', failure: 'انقطع' }
    );

    expect(stored.pending?.status).toBe('sending');
  });

  it('is dropped when the thread has drawn the stored row', () => {
    const started = chatAssistantReducer(stateOf(), { type: 'turnStarted', pending: PENDING });
    expect(chatAssistantReducer(started, { type: 'pendingDismissed' }).pending).toBeNull();
  });
});

describe('the phase line', () => {
  it('has no phase until the server asserts a genuine one', () => {
    const started = chatAssistantReducer(stateOf(), { type: 'turnStarted', pending: PENDING });
    expect(started.phase).toBeNull();

    const thinking = chatAssistantReducer(started, {
      type: 'phaseSeen',
      phase: { kind: 'thinking' },
    });
    expect(thinking.phase).toEqual({ kind: 'thinking' });

    const typing = chatAssistantReducer(thinking, {
      type: 'phaseSeen',
      phase: { kind: 'typing' },
    });
    expect(typing.phase).toEqual({ kind: 'typing' });
  });

  it('follows the tool lifecycle and returns to thinking when it closes', () => {
    const tool = chatAssistantReducer(stateOf({ phase: { kind: 'thinking' } }), {
      type: 'toolStarted',
      name: 'list_certificates',
      activity: ACTIVITY,
    });
    expect(tool.phase).toEqual({
      kind: 'tool',
      name: 'list_certificates',
      activity: ACTIVITY,
    });

    const proposal = chatAssistantReducer(tool, { type: 'proposalSeen' });
    expect(proposal.phase).toEqual({ kind: 'proposal' });

    const closed = chatAssistantReducer(tool, { type: 'toolFinished' });
    expect(closed.phase).toEqual({ kind: 'thinking' });
  });

  it('is cleared when the turn settles', () => {
    const state = chatAssistantReducer(stateOf({ phase: { kind: 'typing' } }), {
      type: 'turnSettled',
      failure: null,
    });

    expect(state.phase).toBeNull();
  });
});
