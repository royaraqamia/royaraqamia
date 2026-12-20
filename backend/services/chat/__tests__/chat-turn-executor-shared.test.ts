import { describe, expect, it, vi } from 'vitest';

import type { AiChatClient, AiChatStreamEvent, AiChatWireMessage } from '@/backend/clients/ai-chat';
import type { AgentTurnEventsRepository } from '@/backend/repositories/chat/agent-turn-events-repository';
import type {
  AgentTurnRow,
  ChatAgentRepository,
} from '@/backend/repositories/chat/chat-agent-repository';
import {
  ChatAgentService,
  type ChatAgentServiceDeps,
} from '@/backend/services/chat/chat-agent-service';
import { ChatTurnRunnerService } from '@/backend/services/chat/chat-turn-runner-service';
import type { ChatService } from '@/backend/services/chat/chat-service';
import type { SkillTelemetryRepository } from '@/backend/repositories/chat/skill-telemetry-repository';
import type { ChatAgentAllowance, ChatAttachmentInput } from '@/shared/contracts/chat';
import type { ScreenContext } from '@/shared/contracts/screen-context';

/**
 * The gate and the worker are adapters, not two assemblies. The eval builds an
 * `AgentTurnRow` and calls `executeTurn`; the worker claims the same row and
 * calls the same method. This test drives one row through both doors and pins
 * the wire messages, so a second opening builder cannot creep back in green.
 */

const CONTEXT = { supabase: {} as never, ip: 'worker' };
const ALLOWANCE: ChatAgentAllowance = {
  plan: 'pro',
  member: { used: 3, cap: 40 },
  project: { used: 10, limit: 200 },
  resetsAt: '2026-11-30T00:00:00.000Z',
  apps: { used: 0, cap: 0, connected: 0 },
  coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
};
const SCREEN: ScreenContext = {
  route: '/spendtrack/expenses',
  product: 'spendtrack',
  screenId: 'spendtrack',
  title: 'المصروفات',
  overlays: [],
  focus: null,
  tab: null,
  fields: {},
  text: '',
  updatedAt: '2026-11-29T09:00:00.000Z',
};
const VOICE: ChatAttachmentInput = {
  storagePath: 'voice-1',
  fileName: 'voice.ogg',
  mimeType: 'audio/ogg',
  byteSize: 128,
};
const NOTE: ChatAttachmentInput = {
  storagePath: 'note-1',
  fileName: 'note.txt',
  mimeType: 'text/plain',
  byteSize: 128,
};

const cases = [
  { name: 'a plain question', question: 'مرحبا', screen: undefined, attachments: [] },
  { name: 'a stored screen', question: 'أين أنا؟', screen: SCREEN, attachments: [] },
  { name: 'a voice note', question: '', screen: undefined, attachments: [VOICE] },
  { name: 'a text attachment', question: 'ما في الملف؟', screen: undefined, attachments: [NOTE] },
];

function build(row: AgentTurnRow, transcript: string) {
  const wire: AiChatWireMessage[][] = [];
  const client: AiChatClient = {
    model: 'recording-model',
    async *streamReply() {},
    reply: async () => '',
    transcribe: async () => transcript,
    async *streamWithTools(messages: AiChatWireMessage[]): AsyncGenerator<AiChatStreamEvent> {
      wire.push(messages);
      yield { type: 'text', text: 'جواب' };
    },
  };

  const agent = {
    allowance: vi.fn(async () => ALLOWANCE),
    insertAgentMessage: vi.fn(async (conversationId: string, body: string) => ({
      id: 'answer-1',
      conversationId,
      senderId: null,
      senderKind: 'agent' as const,
      body,
      replyToId: null,
      editedAt: null,
      deletedAt: null,
      createdAt: '2026-11-29T09:00:01.000Z',
      clientId: null,
    })),
    startTurn: vi.fn(async () => row.id),
    setMessageMedia: vi.fn(async () => undefined),
    setTurnQuestion: vi.fn(async () => undefined),
    setMessageTranscript: vi.fn(async () => true),
    recordAttempt: vi.fn(async () => undefined),
    settleTurn: vi.fn(async () => undefined),
    failTurn: vi.fn(async () => undefined),
    dueTurns: vi.fn(async () => []),
    claimTurn: vi.fn(async () => null),
    claimQueuedTurn: vi.fn(async () => row),
    findTurn: vi.fn(async () => row),
    setConversationPhase: vi.fn(async () => undefined),
    cancelTurn: vi.fn(async () => false),
  } as unknown as ChatAgentRepository;

  const chats = {
    listMessages: vi.fn(async () => ({ messages: [], nextCursor: null, actions: [] })),
    getThread: vi.fn(async () => null),
    specialistKeyOf: vi.fn(async () => null),
    sendMessage: vi.fn(async () => null),
  } as unknown as ChatService;

  const deps: ChatAgentServiceDeps = {
    agent,
    telemetry: {
      record: vi.fn(async () => undefined),
      outcomes: vi.fn(async () => []),
    } satisfies SkillTelemetryRepository,
    chats,
    attachments: {
      download: vi.fn(async () => new TextEncoder().encode('ملف')),
      upload: vi.fn(async () => true),
    },
    reserve: vi.fn(async () => ({ eventId: 'event-1', release: vi.fn(async () => undefined) })),
    reserveAppCall: vi.fn(async () => ({
      eventId: 'app-event-1',
      release: vi.fn(async () => undefined),
    })),
    usageState: vi.fn(async () => ({
      plan: 'pro' as const,
      unlimited: false,
      expiresAt: null,
      counters: [],
    })),
    client,
    actions: {
      propose: vi.fn(async () => ({ message: {} as never, action: {} as never })),
      recordRun: vi.fn(async () => undefined),
    },
  };
  const service = new ChatAgentService(deps);

  const events: AgentTurnEventsRepository = {
    append: vi.fn(async () => 1),
    readAfter: vi.fn(async () => []),
    latestSeq: vi.fn(async () => 0),
    readTail: vi.fn(async () => ({ events: [], turnState: null })),
  };
  const runner = new ChatTurnRunnerService({
    turns: {
      claimQueuedTurn: agent.claimQueuedTurn,
      failTurn: agent.failTurn,
      settleTurn: agent.settleTurn,
      queueStats: vi.fn(async () => ({
        queued: 0,
        running: 0,
        oldestWaitMs: 0,
        oldestRunMs: 0,
      })),
    },
    events,
    openSession: vi.fn(async () => ({
      supabase: {} as never,
      release: vi.fn(async () => undefined),
    })),
    service: () => ({ executeTurn: service.executeTurn.bind(service) }),
    queue: { poolSize: 1, queueMax: 8, alertPct: 80, metricsMs: 60_000 },
    sleep: async () => undefined,
  });

  return { service, runner, wire, events };
}

describe('the worker and the scored eval share one turn executor', () => {
  for (const testCase of cases) {
    it(testCase.name, async () => {
      const row: AgentTurnRow = {
        id: 'turn-1',
        conversationId: 'conversation-1',
        memberId: 'user-1',
        question: testCase.question,
        resumes: 1,
        ...(testCase.screen ? { screen: testCase.screen } : {}),
        ...(testCase.attachments.length ? { attachments: testCase.attachments } : {}),
      };
      const transcript = 'اشتريت قهوة';
      const evalSide = build(row, transcript);
      for await (const _event of evalSide.service.executeTurn(row, CONTEXT)) {
        // The eval consumes the stream exactly as the scored tier does.
      }

      const workerSide = build(row, transcript);
      const outcome = await workerSide.runner.runOnce();

      expect(outcome).toBe('ran');
      expect(evalSide.wire).toHaveLength(1);
      expect(workerSide.wire).toHaveLength(1);
      // Byte-identical, not merely equal by structure: the two doors assemble
      // the same messages from the same row.
      expect(JSON.stringify(workerSide.wire[0])).toBe(JSON.stringify(evalSide.wire[0]));
      expect(workerSide.events.append).toHaveBeenCalled();
    });
  }
});
