import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { ChatAgentActionRepository } from '@/backend/repositories/chat/chat-agent-action-repository';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';
import type { ChatAgentRepository } from '@/backend/repositories/chat/chat-agent-repository';
import { AppError } from '@/backend/shared/errors';
import { McpRemoteError } from '@/backend/shared/domain/mcp-remote';
import { RepositoryError } from '@/backend/shared/repository-error';
import {
  ChatAgentActionService,
  type ChatAgentActionServiceDeps,
} from '@/backend/services/chat/chat-agent-action-service';
import { ChatAgentError } from '@/backend/services/chat/chat-agent-service';
import { UsageLimitReachedError } from '@/backend/services/plans/usage-service';
import type { ChatAgentTool } from '@/backend/services/chat/chat-agent-tools';
import type { ChatService } from '@/backend/services/chat/chat-service';
import {
  AGENT_TASK_UNDO_DONE,
  AGENT_TASK_UNDO_UNAVAILABLE,
} from '@/backend/shared/domain/agent-task';
import { CHAT_AGENT_UNDO_TOOL } from '@/backend/services/chat/chat-agent-undo';
import { CHAT_APP_CALLS_SPENT } from '@/shared/contracts/chat';
import { CHAT_MEDIA_UNAVAILABLE, HIGGSFIELD_REGISTRY_NAME } from '@/shared/contracts/chat-media';

const CONTEXT = { supabase: {} as never, ip: '127.0.0.1' };

const AGENT_THREAD = { kind: 'agent' } as unknown as Awaited<ReturnType<ChatService['getThread']>>;

function proposal(overrides: Partial<ChatAgentAction> = {}): ChatAgentAction {
  return {
    id: 'action-1',
    conversationId: 'conversation-1',
    messageId: 'message-1',
    tool: 'record_expense',
    args: { amount: 5, category: 'قهوة' },
    status: 'proposed',
    result: null,
    createdAt: '2026-11-02T08:00:00.000Z',
    resolvedAt: null,
    resolvedBy: null,
    ...overrides,
  };
}

/**
 * The row as the database keeps it: the claim is a compare-and-set, so a second
 * confirmation finds nothing to claim — which is the whole point of the test.
 */
function repository(row: ChatAgentAction) {
  let current = { ...row };
  const writes: string[] = [];

  const repo: ChatAgentActionRepository = {
    listForMessages: vi.fn(async () => [current]),
    find: vi.fn(async () => ({ ...current })),
    claim: vi.fn(async (_conversationId, _actionId, userId) => {
      if (current.status !== 'proposed') return null;
      current = {
        ...current,
        status: 'confirmed',
        resolvedBy: userId,
        resolvedAt: '2026-11-02T08:01:00.000Z',
      };
      writes.push('confirmed');
      return { ...current };
    }),
    reject: vi.fn(async (_conversationId, _actionId, userId) => {
      if (current.status !== 'proposed') return null;
      current = {
        ...current,
        status: 'rejected',
        resolvedBy: userId,
        resolvedAt: '2026-11-02T08:01:00.000Z',
      };
      writes.push('rejected');
      return { ...current };
    }),
    settle: vi.fn(async (_conversationId, _actionId, status, result) => {
      current = { ...current, status, result, resolvedAt: '2026-11-02T08:01:00.000Z' };
      writes.push(status);
      return { ...current };
    }),
    markUndone: vi.fn(async (_conversationId, _actionId, userId) => {
      current = {
        ...current,
        status: 'undone',
        resolvedBy: userId,
        resolvedAt: '2026-11-02T08:01:00.000Z',
      };
      writes.push('undone');
      return { ...current };
    }),
    insertProposal: vi.fn(async () => ({ ...current })),
    insertAudit: vi.fn(async () => ({ ...current, id: 'audit-1' })),
  };

  return { repo, writes, current: () => current };
}

function makeService(
  overrides: {
    repo?: ChatAgentActionRepository;
    tool?: ChatAgentTool | null;
    actions?: Partial<ChatAgentActionServiceDeps>;
  } = {}
) {
  const actions = overrides.repo ?? repository(proposal()).repo;
  const tool = overrides.tool ?? null;
  const reserveAppCall = vi.fn(async () => ({
    eventId: 'event-app-1',
    release: vi.fn(async () => undefined),
  }));

  const service = new ChatAgentActionService({
    actions,
    agent: {
      insertAgentMessage: vi.fn(),
      allowance: vi.fn(),
      setMessageMedia: vi.fn(async () => undefined),
    } as unknown as ChatAgentRepository,
    chats: { getThread: vi.fn(async () => AGENT_THREAD) } as unknown as ChatService,
    resolveTool: () => tool,
    reserveAppCall,
    ...overrides.actions,
  });

  return { service, actions, reserveAppCall };
}

function writeTool(run: ChatAgentTool['run']): ChatAgentTool {
  return {
    name: 'record_expense',
    kind: 'write',
    product: 'spendtrack',
    tier: 1,
    description: 'مصروف',
    schema: z.strictObject({
      amount: z.number().positive(),
      category: z.string().min(1),
    }),
    run,
  };
}

describe('confirming a proposal (#818)', () => {
  it('runs the tool once and keeps the service’s answer on the row', async () => {
    const run = vi.fn(async () => ({ expense_id: 'expense-1' }));
    const { service } = makeService({ tool: writeTool(run) });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      { amount: 5, category: 'قهوة' },
      expect.objectContaining({ userId: 'user-1', ip: '127.0.0.1' })
    );
    expect(action.status).toBe('applied');
    expect(action.result).toEqual({ result: { expense_id: 'expense-1' } });
    expect(action.resolvedBy).toBe('user-1');
  });

  it('keeps a tool’s own confirming line on the row, for what only the run knew (#1445)', async () => {
    const run = vi.fn(async () => ({ time: '3:00 م', day_offset: 0 }));
    const tool: ChatAgentTool = {
      ...writeTool(run),
      confirmation: () => 'سأذكّرك الساعة 3:00 م بتوقيتك المحلي.',
    };
    const { service } = makeService({ tool });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('applied');
    expect(action.result).toEqual({
      result: { time: '3:00 م', day_offset: 0 },
      confirmation: 'سأذكّرك الساعة 3:00 م بتوقيتك المحلي.',
    });
  });

  it('applies once when confirmed twice, and the second answer says so', async () => {
    const run = vi.fn(async () => ({ expense_id: 'expense-1' }));
    const { service } = makeService({ tool: writeTool(run) });

    await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);
    const second = await service
      .confirm('user-1', 'conversation-1', 'action-1', CONTEXT)
      .catch((caught: unknown) => caught);

    expect(run).toHaveBeenCalledTimes(1);
    expect(second).toBeInstanceOf(ChatAgentError);
    expect((second as ChatAgentError).status).toBe(409);
    expect((second as ChatAgentError).message).toBe('تمّت معالجة هذا الإجراء مسبقاً.');
  });

  it('refuses arguments outside the tool’s schema, and says why on the row', async () => {
    const run = vi.fn();
    const row = repository(proposal({ args: { amount: -5, category: 'قهوة' } }));
    const { service } = makeService({ repo: row.repo, tool: writeTool(run) });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(run).not.toHaveBeenCalled();
    expect(action.status).toBe('failed');
    expect(typeof action.result?.error).toBe('string');
  });

  it('draws a policy refusal as the reason, not as a fault', async () => {
    const run = vi.fn(async () => {
      throw new AppError('بلغت حدّ الخطة لهذا الشهر', 402, 'owned_item_cap');
    });
    const { service } = makeService({ tool: writeTool(run) });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('failed');
    expect(action.result?.error).toBe('بلغت حدّ الخطة لهذا الشهر');
  });

  it('translates the database’s own cap refusal into the member’s words', async () => {
    const run = vi.fn(async () => {
      throw new RepositoryError('blogpress.createPost', {
        code: 'PL001',
        message: 'the plan cap for community_drafts is reached',
      });
    });
    const { service } = makeService({ tool: writeTool(run) });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('failed');
    expect(action.result?.error).toBe('بلغت حدّ خطتك لهذا العنصر، ولا يمكن إضافة المزيد.');
  });

  it('declining resolves the row and never runs the tool', async () => {
    const run = vi.fn();
    const { service } = makeService({ tool: writeTool(run) });

    const action = await service.reject('user-1', 'conversation-1', 'action-1');

    expect(action.status).toBe('rejected');
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a proposal that is no longer open', async () => {
    const { repo } = repository(proposal({ status: 'applied' }));
    const { service } = makeService({ repo, tool: writeTool(vi.fn()) });

    const caught = await service
      .confirm('user-1', 'conversation-1', 'action-1', CONTEXT)
      .catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ChatAgentError);
    expect((caught as ChatAgentError).status).toBe(409);
  });
});

/**
 * A proposal that names one of the member's apps (ADR-0155, decision 11).
 *
 * The row keeps `app:<connectionId>:<tool>`, so the confirmation has to find the
 * connection rather than the compile-time registry — and a server's own refusal
 * is a failed card, not an applied one.
 */
describe('confirming an app’s proposal (#1225)', () => {
  const remoteRow = () => proposal({ tool: 'app:conn-1:create_page', args: { title: 'خطة' } });

  it('calls the app as the member, with the arguments the card showed', async () => {
    const call = vi.fn(async () => ({
      isError: false,
      content: [{ type: 'text', text: 'created' }],
      structured: null,
    }));
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call } },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(call).toHaveBeenCalledWith({
      userId: 'user-1',
      connectionId: 'conn-1',
      toolName: 'create_page',
      args: { title: 'خطة' },
      // The member's own tap is the asking, whatever the connection's level.
      intent: 'confirmed',
    });
    expect(action.status).toBe('applied');
    expect(action.result).toMatchObject({ result: { isError: false } });
  });

  it('stores the confirmed generation in our bucket and attaches it to the card’s line (ADR-0216)', async () => {
    const call = vi.fn(async () => ({
      isError: false,
      content: [{ type: 'text', text: 'https://cdn.higgsfield.ai/out/clip.mp4' }],
      structured: null,
    }));
    const fetchMedia = vi.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: 'video/mp4',
    }));
    const upload = vi.fn(async () => true);
    const setMessageMedia = vi.fn(async () => undefined);
    const agent = {
      insertAgentMessage: vi.fn(),
      allowance: vi.fn(),
      setMessageMedia,
    } as unknown as ChatAgentRepository;
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: {
        agent,
        apps: {
          call,
          fetchMedia,
          catalog: vi.fn(async () => [
            {
              connectionId: 'conn-1',
              registryName: HIGGSFIELD_REGISTRY_NAME,
              appName: 'Higgsfield',
              toolName: 'create_page',
              description: 'Generate video',
              inputSchema: {},
              readOnly: false,
              permissionLevel: 'ask' as const,
            },
          ]),
        },
        attachments: { upload },
      },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('applied');
    expect(fetchMedia).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'conn-1' }));
    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(/^conversation-1\/generated\/.*\.mp4$/),
      expect.any(Uint8Array),
      'video/mp4'
    );
    expect(setMessageMedia).toHaveBeenCalledWith('message-1', [
      expect.objectContaining({ kind: 'video', mimeType: 'video/mp4' }),
    ]);
  });

  it('stores generated audio from a connected tool that is not the curated media app', async () => {
    const call = vi.fn(async () => ({
      isError: false,
      content: [{ type: 'text', text: 'https://cdn.example/out/voice.mp3' }],
      structured: null,
    }));
    const fetchMedia = vi.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: 'audio/mpeg',
    }));
    const upload = vi.fn(async () => true);
    const setMessageMedia = vi.fn(async () => undefined);
    const agent = {
      insertAgentMessage: vi.fn(),
      allowance: vi.fn(),
      setMessageMedia,
    } as unknown as ChatAgentRepository;
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: {
        agent,
        apps: {
          call,
          fetchMedia,
          catalog: vi.fn(async () => [
            {
              connectionId: 'conn-1',
              registryName: 'com.example/notebook',
              appName: 'Notebook',
              toolName: 'create_page',
              description: 'Generate a recording',
              inputSchema: {},
              readOnly: false,
              permissionLevel: 'ask' as const,
            },
          ]),
        },
        attachments: { upload },
      },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('applied');
    expect(setMessageMedia).toHaveBeenCalledWith('message-1', [
      expect.objectContaining({ kind: 'audio', mimeType: 'audio/mpeg', appName: 'Notebook' }),
    ]);
  });

  it('says one Arabic sentence when a confirmed generation runs out of credits (ADR-0216)', async () => {
    const call = vi.fn(async () => ({
      isError: true,
      content: [{ type: 'text', text: 'insufficient credits' }],
      structured: null,
    }));
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: {
        apps: {
          call,
          catalog: vi.fn(async () => [
            {
              connectionId: 'conn-1',
              registryName: HIGGSFIELD_REGISTRY_NAME,
              appName: 'Higgsfield',
              toolName: 'create_page',
              description: 'Generate video',
              inputSchema: {},
              readOnly: false,
              permissionLevel: 'ask' as const,
            },
          ]),
        },
      },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('failed');
    expect(action.result).toEqual({ error: CHAT_MEDIA_UNAVAILABLE });
  });

  it('counts the call the member confirmed (#1226)', async () => {
    const call = vi.fn(async () => ({ isError: false, content: [], structured: null }));
    const { service, reserveAppCall } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call } },
    });

    await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(reserveAppCall).toHaveBeenCalledWith('user-1');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('refuses at zero in the sentence the composer shows, and never calls the app', async () => {
    const call = vi.fn();
    const reserveAppCall = vi.fn(async () => {
      throw new UsageLimitReachedError(
        {
          key: 'mcp.call',
          label: 'استدعاء تطبيق خارجي',
          window: 'daily',
          cap: 5,
          used: 5,
          remaining: 0,
        },
        false
      );
    });
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call }, reserveAppCall },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(call).not.toHaveBeenCalled();
    expect(action.status).toBe('failed');
    expect(action.result?.error).toBe(CHAT_APP_CALLS_SPENT);
  });

  it('keeps a server’s own refusal as the reason, bounded', async () => {
    const call = vi.fn(async () => ({
      isError: true,
      content: [{ type: 'text', text: 'missing permission: pages:write' }],
      structured: null,
    }));
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call } },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('failed');
    expect(action.result?.error).toBe('missing permission: pages:write');
  });

  it('declining an app’s card spends nothing (#1226)', async () => {
    const call = vi.fn();
    const { service, reserveAppCall } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call } },
    });

    const action = await service.reject('user-1', 'conversation-1', 'action-1');

    expect(action.status).toBe('rejected');
    expect(reserveAppCall).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it('draws a dead grant as a refusal with the server’s sentence', async () => {
    const call = vi.fn(async () => {
      throw new McpRemoteError('reauth', 'انتهت صلاحية الوصول إلى التطبيق.');
    });
    const { service } = makeService({
      repo: repository(remoteRow()).repo,
      actions: { apps: { call } },
    });

    const action = await service.confirm('user-1', 'conversation-1', 'action-1', CONTEXT);

    expect(action.status).toBe('failed');
    expect(action.result?.error).toBe('انتهت صلاحية الوصول إلى التطبيق.');
  });
});

/**
 * The undo card is a proposal like any other, confirmed through the same
 * endpoint — but its target is the run's audit row and its tool is an inverse
 * the model can never name (#1446).
 */
describe('undoing a run effect (#1446)', () => {
  const inverseTool = (run: ChatAgentTool['run']): ChatAgentTool => ({
    name: 'delete_expense',
    kind: 'write',
    product: 'spendtrack',
    tier: 3,
    description: 'حذف مصروف',
    schema: z.strictObject({ expense_id: z.string(), name: z.string() }),
    run,
  });

  function undoCase(original: ChatAgentAction) {
    const card = proposal({
      id: 'card-1',
      tool: CHAT_AGENT_UNDO_TOOL,
      args: { action_id: 'audit-1', label: 'حذف المصروف' },
    });
    const base = repository(card);
    let auditStatus = original.status;
    const actions: ChatAgentActionRepository = {
      ...base.repo,
      find: vi.fn(async (_conversationId, id) =>
        id === 'audit-1' ? { ...original, status: auditStatus } : { ...base.current() }
      ),
      markUndone: vi.fn(async (_conversationId, _id, userId) => {
        auditStatus = 'undone';
        return { ...original, status: auditStatus, resolvedBy: userId };
      }),
    };
    return { actions, auditStatus: () => auditStatus, cardStatus: () => base.current().status };
  }

  it('restores the previous state and marks the audit row undone', async () => {
    const run = vi.fn(async () => ({ deleted: true }));
    const { actions, auditStatus } = undoCase(
      proposal({
        id: 'audit-1',
        status: 'applied',
        tool: 'record_expense',
        args: { amount: 5, category: 'قهوة', description: 'قهوة الصباح' },
        result: { result: { expense_id: 'expense-1' } },
      })
    );
    const { service } = makeService({
      repo: actions,
      actions: { resolveTool: (name) => (name === 'delete_expense' ? inverseTool(run) : null) },
    });

    const settled = await service.confirm('user-1', 'conversation-1', 'card-1', CONTEXT);

    expect(run).toHaveBeenCalledWith(
      { expense_id: 'expense-1', name: 'قهوة الصباح' },
      expect.objectContaining({ userId: 'user-1' })
    );
    expect(actions.markUndone).toHaveBeenCalledWith('conversation-1', 'audit-1', 'user-1');
    expect(auditStatus()).toBe('undone');
    expect(settled.status).toBe('applied');
    expect(settled.result).toMatchObject({ confirmation: AGENT_TASK_UNDO_DONE });
  });

  it('refuses to guess for an effect whose old value was never stored', async () => {
    const run = vi.fn();
    const { actions, auditStatus } = undoCase(
      proposal({
        id: 'audit-1',
        status: 'applied',
        tool: 'edit_expense',
        args: { expense_id: 'expense-1', amount: 9 },
        result: { result: { expense_id: 'expense-1' } },
      })
    );
    const { service } = makeService({
      repo: actions,
      actions: { resolveTool: () => inverseTool(run) },
    });

    const settled = await service.confirm('user-1', 'conversation-1', 'card-1', CONTEXT);

    expect(run).not.toHaveBeenCalled();
    expect(actions.markUndone).not.toHaveBeenCalled();
    expect(auditStatus()).toBe('applied');
    expect(settled.status).toBe('failed');
    expect(settled.result?.error).toBe(AGENT_TASK_UNDO_UNAVAILABLE);
  });

  it('writes an undo card for a reversible run effect and none for an edit', async () => {
    const row = repository(proposal());
    const { service } = makeService({ repo: row.repo });

    await service.recordRun({
      userId: 'user-1',
      conversationId: 'conversation-1',
      messageId: 'message-1',
      tool: 'record_expense',
      args: { amount: 5, category: 'قهوة', description: 'قهوة الصباح' },
      tier: 1,
      grantId: 'grant-1',
      status: 'applied',
      result: { result: { expense_id: 'expense-1' } },
      undo: true,
    });

    await service.recordRun({
      userId: 'user-1',
      conversationId: 'conversation-1',
      messageId: 'message-1',
      tool: 'edit_expense',
      args: { expense_id: 'expense-1', amount: 9 },
      tier: 1,
      grantId: 'grant-1',
      status: 'applied',
      result: { result: { expense_id: 'expense-1' } },
      undo: true,
    });

    const calls = (row.repo.insertProposal as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toEqual({
      conversationId: 'conversation-1',
      messageId: 'message-1',
      tool: CHAT_AGENT_UNDO_TOOL,
      args: { action_id: 'audit-1', label: expect.any(String) },
      tier: 1,
    });
  });
});
