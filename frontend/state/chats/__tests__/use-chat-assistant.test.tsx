import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getChatAssistant: vi.fn(),
  streamChatAgentTurn: vi.fn(),
  pendingTurnFor: vi.fn((_id: string): { turnId: string; after: number } | null => null),
  resumePendingChatAgentTurn: vi.fn(
    async (
      _id: string,
      _onEvent: (event: unknown) => void,
      _signal?: AbortSignal
    ): Promise<boolean> => false
  ),
  stopChatAgentTurn: vi.fn(async () => undefined),
}));

vi.mock('@/frontend/api/chats', () => ({
  getChatAssistant: api.getChatAssistant,
  streamChatAgentTurn: api.streamChatAgentTurn,
  pendingTurnFor: api.pendingTurnFor,
  resumePendingChatAgentTurn: api.resumePendingChatAgentTurn,
  stopChatAgentTurn: api.stopChatAgentTurn,
}));

const transport = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
  removeChatAttachmentObjects: vi.fn(),
}));

vi.mock('@/frontend/transport/supabase/chat-attachments', () => transport);

const { useChatAssistant } = await import('@/frontend/state/chats/use-chat-assistant');
const { useAssistantPhase, clearAssistantTurn } =
  await import('@/frontend/state/chats/assistant-turn');

const ALLOWANCE = {
  plan: 'pro' as const,
  member: { used: 1, cap: 40 },
  project: { used: 2, limit: 200 },
  resetsAt: '2026-11-03T00:00:00.000Z',
  apps: { used: 0, cap: 0, connected: 0 },
  coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
};

const STORED_MESSAGE = {
  id: 'message-1',
  conversationId: 'c-1',
  senderId: 'user-1',
  senderKind: 'user' as const,
  body: 'كيف أبدأ؟',
  replyToId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-11-09T10:00:00.000Z',
  attachments: [],
  replyTo: null,
};

async function flush(): Promise<void> {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
}

describe('useChatAssistant', () => {
  beforeEach(() => {
    api.getChatAssistant.mockReset();
    api.streamChatAgentTurn.mockReset();
    api.pendingTurnFor.mockReset();
    api.pendingTurnFor.mockReturnValue(null);
    api.resumePendingChatAgentTurn.mockReset();
    api.resumePendingChatAgentTurn.mockResolvedValue(false);
    api.getChatAssistant.mockResolvedValue({ available: true, allowance: ALLOWANCE });
    transport.uploadChatAttachment.mockReset();
    transport.removeChatAttachmentObjects.mockReset();
  });

  afterEach(() => {
    clearAssistantTurn('c-1');
    vi.clearAllMocks();
  });

  /**
   * A picture has to be in the bucket before the turn names it: the route reads
   * the bytes back and hands them to the model as an image part (ADR-0139), so
   * the upload is what makes the turn possible at all — and the metadata it
   * returns is what the route is given.
   */
  it('uploads the picture before the turn, and sends what the upload returned', async () => {
    const order: string[] = [];
    const uploaded = {
      storagePath: 'c-1/uuid/shot.webp',
      fileName: 'shot.webp',
      mimeType: 'image/webp',
      byteSize: 12_345,
    };
    transport.uploadChatAttachment.mockImplementation(async () => {
      order.push('upload');
      return uploaded;
    });
    api.streamChatAgentTurn.mockImplementation(
      async (
        _id: string,
        _body: string,
        _onEvent: (event: unknown) => void,
        attachments: unknown[]
      ) => {
        order.push('stream');
        expect(attachments).toEqual([uploaded]);
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    const file = new File(['bytes'], 'shot.png', { type: 'image/png' });

    await act(async () => {
      await result.current.ask('', [file]);
    });

    expect(order).toEqual(['upload', 'stream']);
    expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-1', file);
    expect(result.current.error).toBeNull();
  });

  /**
   * A pick is uploaded when it is made (#2421). The turn is handed the draft's
   * stored descriptors, so a file staged on this or another device reaches the
   * message as the same object instead of a second copy.
   */
  it('sends the draft’s stored files with the turn and uploads nothing again', async () => {
    const stored = {
      storagePath: 'c-1/uuid/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      byteSize: 3,
    };
    api.streamChatAgentTurn.mockResolvedValue(undefined);

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));

    await act(async () => {
      await result.current.ask('سؤال', [], { attachments: [stored] });
    });

    expect(transport.uploadChatAttachment).not.toHaveBeenCalled();
    expect(api.streamChatAgentTurn).toHaveBeenCalledWith(
      'c-1',
      'سؤال',
      expect.any(Function),
      [stored],
      null,
      expect.any(AbortSignal)
    );
  });

  it('sends a shared point as a turn with no words or files', async () => {
    api.streamChatAgentTurn.mockResolvedValue(undefined);
    const location = { latitude: 33.51381, longitude: 36.27653, accuracy: 12 };
    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));

    await act(async () => {
      await result.current.ask('', [], { location });
    });

    expect(api.streamChatAgentTurn).toHaveBeenCalledWith(
      'c-1',
      '',
      expect.any(Function),
      [],
      null,
      expect.any(AbortSignal),
      location
    );
  });

  it('keeps the stored files on a retry, and takes back only its own upload', async () => {
    const stored = {
      storagePath: 'c-1/uuid/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      byteSize: 3,
    };
    const fresh = {
      storagePath: 'c-1/uuid/shot.webp',
      fileName: 'shot.webp',
      mimeType: 'image/webp',
      byteSize: 12_345,
    };
    transport.uploadChatAttachment.mockResolvedValue(fresh);
    api.streamChatAgentTurn.mockRejectedValue(new Error('انقطع الاتصال'));

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    const file = new File(['bytes'], 'shot.png', { type: 'image/png' });

    await act(async () => {
      await result.current.ask('سؤال', [file], { attachments: [stored] });
    });

    // The draft's objects are still the draft's: only this turn's upload goes.
    expect(transport.removeChatAttachmentObjects).toHaveBeenCalledWith([fresh.storagePath]);

    api.streamChatAgentTurn.mockImplementation(
      async (
        _id: string,
        _body: string,
        _onEvent: (event: unknown) => void,
        attachments: unknown[]
      ) => {
        expect(attachments).toEqual([stored, fresh]);
      }
    );

    await act(async () => {
      result.current.retryPending();
    });

    expect(api.streamChatAgentTurn).toHaveBeenCalledTimes(2);
    // The failed attempt already took its upload back, so the retry uploads the
    // bytes again; the stored file was never re-uploaded.
    expect(transport.uploadChatAttachment).toHaveBeenCalledTimes(2);
  });

  it('takes the uploaded objects back when the turn is refused', async () => {
    const uploaded = {
      storagePath: 'c-1/uuid/shot.webp',
      fileName: 'shot.webp',
      mimeType: 'image/webp',
      byteSize: 12_345,
    };
    transport.uploadChatAttachment.mockResolvedValue(uploaded);
    api.streamChatAgentTurn.mockRejectedValue(new Error('ثلاث صور في السؤال الواحد'));

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));

    await act(async () => {
      await result.current.ask('', [new File(['bytes'], 'shot.png', { type: 'image/png' })]);
    });

    expect(transport.removeChatAttachmentObjects).toHaveBeenCalledWith([uploaded.storagePath]);
    expect(result.current.error).toBe('ثلاث صور في السؤال الواحد');
  });

  it('stops a running answer without losing the question or the text already written', async () => {
    let rejectStream: ((error: Error) => void) | null = null;
    let seenSignal: AbortSignal | undefined;
    api.streamChatAgentTurn.mockImplementation(
      async (_id, _body, onEvent: (event: unknown) => void, _attachments, _screen, signal) => {
        seenSignal = signal;
        onEvent({ type: 'delta', text: 'جزء من الرد' });
        await new Promise<void>((_resolve, reject) => {
          rejectStream = reject;
        });
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    let asking!: Promise<boolean>;
    act(() => {
      asking = result.current.ask('سؤال', []);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.isStreaming).toBe(true);
    expect(seenSignal).toBeDefined();

    await act(async () => {
      result.current.stop();
      rejectStream?.(new Error('Aborted'));
      await asking;
    });

    expect(seenSignal?.aborted).toBe(true);
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.interrupted).toBe('جزء من الرد');
  });

  it('a follow-up stops the running answer and starts its own turn', async () => {
    const bodies: string[] = [];
    const rejects: Array<(error: Error) => void> = [];
    api.streamChatAgentTurn.mockImplementation(
      async (_id, body, _onEvent, _attachments, _screen, signal) => {
        bodies.push(body);
        void signal;
        await new Promise<void>((_resolve, reject) => {
          rejects.push(reject);
        });
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    act(() => {
      void result.current.ask('الأول', []);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(bodies).toEqual(['الأول']);

    await act(async () => {
      void result.current.ask('الثاني', []);
    });
    await act(async () => {
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    });
    expect(bodies).toEqual(['الأول', 'الثاني']);
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.pending?.message.body).toBe('الثاني');

    await act(async () => {
      rejects.forEach((reject) => reject(new Error('Aborted')));
    });
  });

  it('keeps the uploaded bytes when the question was stored before a network drop', async () => {
    const uploaded = {
      storagePath: 'c-1/uuid/shot.webp',
      fileName: 'shot.webp',
      mimeType: 'image/webp',
      byteSize: 12_345,
    };
    transport.uploadChatAttachment.mockResolvedValue(uploaded);
    api.streamChatAgentTurn.mockImplementation(
      async (_id, _body, onEvent: (event: unknown) => void) => {
        onEvent({
          type: 'question',
          message: {
            id: 'message-9',
            conversationId: 'c-1',
            senderId: 'user-1',
            senderKind: 'user',
            body: 'سؤال',
            replyToId: null,
            editedAt: null,
            deletedAt: null,
            createdAt: '2026-11-09T10:00:00.000Z',
            attachments: [],
            replyTo: null,
          },
        });
        throw new Error('انقطع الاتصال');
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(async () => {
      await result.current.ask('سؤال', [new File(['bytes'], 'shot.png', { type: 'image/png' })]);
    });

    expect(transport.removeChatAttachmentObjects).not.toHaveBeenCalled();
    expect(result.current.pending?.stored).toBe(true);
  });

  it('keeps the text that arrived before a turn failed', async () => {
    api.streamChatAgentTurn.mockImplementation(
      async (_id: string, _body: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'delta', text: 'بدأت أشرح' });
        onEvent({ type: 'error', error: 'المساعد مشغول الآن، حاول بعد قليل.' });
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));

    await act(async () => {
      await result.current.ask('سؤال', []);
    });

    expect(result.current.interrupted).toBe('بدأت أشرح');
    expect(result.current.streamingText).toBe('');
    expect(result.current.error).toBe('المساعد مشغول الآن، حاول بعد قليل.');
  });

  it('drops it when the next turn starts', async () => {
    api.streamChatAgentTurn.mockImplementation(
      async (_id: string, _body: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'delta', text: 'نصف رد' });
        onEvent({ type: 'error', error: 'انقطع' });
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(async () => {
      await result.current.ask('سؤال', []);
    });
    expect(result.current.interrupted).toBe('نصف رد');

    api.streamChatAgentTurn.mockImplementation(async () => undefined);
    await act(async () => {
      await result.current.ask('سؤال آخر', []);
    });

    expect(result.current.interrupted).toBe('');
    expect(result.current.error).toBeNull();
  });

  it('paints the question before the answer arrives', async () => {
    let release: (() => void) | null = null;
    api.streamChatAgentTurn.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));

    let asking!: Promise<boolean>;
    act(() => {
      asking = result.current.ask('كيف أبدأ؟', []);
    });

    // The line is already the member's, while the turn is still running.
    expect(result.current.pending?.message.body).toBe('كيف أبدأ؟');
    expect(result.current.pending?.status).toBe('sending');
    expect(result.current.isStreaming).toBe(true);

    await act(async () => {
      // Let the send reach the stream, then answer it.
      for (let tick = 0; tick < 5 && !release; tick += 1) await Promise.resolve();
      release?.();
      await asking;
    });
  });

  it('takes the stored row the turn hands back', async () => {
    const stored = {
      id: 'message-1',
      conversationId: 'c-1',
      senderId: 'user-1',
      senderKind: 'user' as const,
      body: 'كيف أبدأ؟',
      replyToId: null,
      editedAt: null,
      deletedAt: null,
      createdAt: '2026-11-09T10:00:00.000Z',
      attachments: [],
      replyTo: null,
    };
    api.streamChatAgentTurn.mockImplementation(
      async (_id: string, _body: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'question', message: stored });
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(async () => {
      await result.current.ask('كيف أبدأ؟', []);
    });

    expect(result.current.pending?.stored).toBe(true);
    expect(result.current.pending?.message.id).toBe('message-1');
  });

  it('keeps a question the server never wrote, and sends it again', async () => {
    api.streamChatAgentTurn.mockRejectedValue(new Error('انقطع الاتصال'));

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(async () => {
      await result.current.ask('سؤال', []);
    });

    expect(result.current.pending?.status).toBe('failed');
    expect(api.streamChatAgentTurn).toHaveBeenCalledTimes(1);

    api.streamChatAgentTurn.mockImplementation(
      async (_id: string, _body: string, onEvent: (event: unknown) => void) => {
        onEvent({
          type: 'question',
          message: {
            id: 'message-2',
            conversationId: 'c-1',
            senderId: 'user-1',
            senderKind: 'user',
            body: 'سؤال',
            replyToId: null,
            editedAt: null,
            deletedAt: null,
            createdAt: '2026-11-09T10:00:00.000Z',
            attachments: [],
            replyTo: null,
          },
        });
      }
    );

    await act(async () => {
      result.current.retryPending();
    });

    expect(api.streamChatAgentTurn).toHaveBeenCalledTimes(2);
    expect(result.current.pending?.message.id).toBe('message-2');
  });

  it('a resumed turn marks the composer streaming and paints its deltas', async () => {
    api.pendingTurnFor.mockReturnValue({ turnId: 'turn-1', after: 2 });
    let release!: () => void;
    const onAnswered = vi.fn();
    api.resumePendingChatAgentTurn.mockImplementation(
      async (_id: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'phase', phase: 'running' });
        onEvent({ type: 'delta', text: 'نصف الرد' });
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        onEvent({ type: 'done', message: STORED_MESSAGE });
        return true;
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, onAnswered));
    await act(flush);

    expect(result.current.isStreaming).toBe(true);
    expect(result.current.streamingText).toBe('نصف الرد');
    expect(result.current.phase).toEqual({ kind: 'writing' });

    await act(async () => {
      release();
      await flush();
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.streamingText).toBe('');
    expect(onAnswered).toHaveBeenCalledTimes(1);
    expect(api.getChatAssistant).toHaveBeenCalledTimes(2);
  });

  it('a resumed turn that proposes a write shows the proposal phase', async () => {
    api.pendingTurnFor.mockReturnValue({ turnId: 'turn-1', after: 0 });
    let release!: () => void;
    api.resumePendingChatAgentTurn.mockImplementation(
      async (_id: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'delta', text: 'سأكتب' });
        onEvent({
          type: 'proposal',
          message: STORED_MESSAGE,
          action: {
            id: 'action-1',
            conversationId: 'c-1',
            messageId: 'message-1',
            tool: 'notes.create',
            args: {},
            status: 'proposed',
            result: null,
            createdAt: '2026-11-09T10:00:01.000Z',
            resolvedAt: null,
            resolvedBy: null,
          },
        });
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        onEvent({ type: 'done', message: STORED_MESSAGE });
        return true;
      }
    );

    const { result } = renderHook(() => ({
      assistant: useChatAssistant('c-1', true, () => undefined),
      presence: useAssistantPhase('c-1'),
    }));
    await act(flush);

    expect(result.current.assistant.phase).toEqual({ kind: 'proposal' });
    expect(result.current.presence).toEqual({ kind: 'proposal' });

    await act(async () => {
      release();
      await flush();
    });

    expect(result.current.assistant.isStreaming).toBe(false);
    expect(result.current.presence).toEqual({ kind: 'proposal' });
  });

  it('a resumed turn updates the tool phase the way a fresh turn does', async () => {
    api.pendingTurnFor.mockReturnValue({ turnId: 'turn-1', after: 0 });
    let advance!: () => void;
    const gate = () =>
      new Promise<void>((resolve) => {
        advance = resolve;
      });
    api.resumePendingChatAgentTurn.mockImplementation(
      async (_id: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'tool_start', id: 'tool-1', name: 'search', activity: 'يقرأ' });
        await gate();
        onEvent({ type: 'tool', id: 'tool-1', name: 'search', label: 'البحث', ok: true });
        await gate();
        onEvent({ type: 'done', message: STORED_MESSAGE });
        return true;
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(flush);

    expect(result.current.phase).toEqual({ kind: 'tool', label: 'يقرأ' });

    await act(async () => {
      advance();
      await flush();
    });

    expect(result.current.phase).toEqual({ kind: 'thinking' });
    expect(result.current.toolsUsed).toEqual(['البحث']);

    await act(async () => {
      advance();
      await flush();
    });

    expect(result.current.isStreaming).toBe(false);
  });

  it('a resumed turn settles on its error frame', async () => {
    api.pendingTurnFor.mockReturnValue({ turnId: 'turn-1', after: 0 });
    api.resumePendingChatAgentTurn.mockImplementation(
      async (_id: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'delta', text: 'بدأت' });
        onEvent({ type: 'error', error: 'انقطع' });
        return true;
      }
    );

    const { result } = renderHook(() => useChatAssistant('c-1', true, () => undefined));
    await act(flush);

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.error).toBe('انقطع');
    expect(result.current.interrupted).toBe('بدأت');
  });
});
