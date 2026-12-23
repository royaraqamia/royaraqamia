import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({
  fetchAuthorized: vi.fn(),
  request: vi.fn(),
}));

vi.mock('@/frontend/transport/supabase/realtime', () => ({
  joinBroadcastChannel: vi.fn(),
  subscribeToPostgresChanges: vi.fn(),
}));

vi.mock('@/frontend/transport/http', () => {
  class ApiError extends Error {
    status: number | undefined;
    constructor(message: string, status?: number) {
      super(message);
      this.status = status;
    }
  }
  return { ApiError, fetchAuthorized: http.fetchAuthorized, request: http.request };
});

import { streamChatAgentTurn } from '@/frontend/api/chats';

const QUESTION = {
  id: 'message-1',
  conversationId: 'c-1',
  senderId: 'u-1',
  senderKind: 'user' as const,
  body: 'سؤال',
  replyToId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-11-09T10:00:00.000Z',
  attachments: [],
  replyTo: null,
};

const ANSWER = {
  ...QUESTION,
  id: 'message-2',
  senderId: null,
  senderKind: 'agent' as const,
  body: 'جواب',
};

function sse(rows: Array<{ seq: number; event: unknown }>): Response {
  const body = rows
    .map(({ seq, event }) => `id: ${seq}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('the assistant turn tail', () => {
  beforeEach(() => {
    localStorage.clear();
    http.fetchAuthorized.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries a dropped stream from the stored cursor and still settles on the answer', async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    let firstGet = true;
    http.fetchAuthorized.mockImplementation(async (url: string) => {
      if (url === '/api/chats/c-1/assistant') {
        return new Response(JSON.stringify({ turnId: 'turn-1', message: QUESTION }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (firstGet) {
        firstGet = false;
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(
                encoder.encode('id: 1\ndata: {"type":"phase","phase":"thinking"}\n\n')
              );
              return;
            }
            controller.error(new Error('network drop'));
          },
        });
        return new Response(stream, { status: 200 });
      }
      return sse([{ seq: 2, event: { type: 'done', message: ANSWER } }]);
    });

    const events: unknown[] = [];
    const pending = streamChatAgentTurn('c-1', 'سؤال', (event) => events.push(event));

    await vi.advanceTimersByTimeAsync(0);
    expect(events).toContainEqual({ type: 'question', message: QUESTION });
    expect(events).toContainEqual({ type: 'phase', phase: 'thinking' });
    expect(JSON.parse(localStorage.getItem('royaraqamia:assistant-turn') ?? '{}')).toEqual({
      'c-1': { turnId: 'turn-1', after: 1 },
    });

    await vi.advanceTimersByTimeAsync(1_000);
    await pending;

    expect(events).toContainEqual({ type: 'done', message: ANSWER });
    const gets = http.fetchAuthorized.mock.calls.filter((call) =>
      String(call[0]).includes('/events')
    );
    expect(gets).toHaveLength(2);
    expect(String(gets[1]?.[0])).toBe('/api/chats/c-1/turns/turn-1/events?after=1');
    expect((gets[1]?.[1] as { headers?: Record<string, string> })?.headers).toMatchObject({
      'Last-Event-ID': '1',
    });
    expect(localStorage.getItem('royaraqamia:assistant-turn')).toBe('{}');
  });
});
