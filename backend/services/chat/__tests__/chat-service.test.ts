import { describe, expect, it, vi } from 'vitest';

import { ChatService, ChatError, type ChatServiceDeps } from '@/backend/services/chat/chat-service';
import {
  AgentThreadCapError,
  AgentThreadExistsError,
  ChatThreadFullError,
} from '@/backend/shared/domain/chat';
import type {
  ChatRepository,
  InsertMessageInput,
} from '@/backend/repositories/chat/chat-repository';
import copy from '@/shared/copy/chat-attachments.json';
import type { MemberProfile } from '@/shared/contracts/users';

const me = '5f0f3c62-6a37-4a0b-9f0e-2b4c8f7a1d33';
const peerId = '0d6a1b51-52a1-4c1f-8a4e-9b0b3d8f6a11';

const peerUser: MemberProfile = {
  id: peerId,
  username: 'sara',
  name: 'سارة',
  avatar_url: null,
  bio: null,
  verified: true,
  is_hidden: false,
};

function makeRepository(
  overrides: Partial<ChatRepository> = {},
  depOverrides: Partial<ChatServiceDeps> = {}
) {
  const repository: ChatRepository = {
    listThreads: vi.fn(async () => []),
    findThreadSummary: vi.fn(async () => null),
    listArchivedThreads: vi.fn(async () => []),
    chatUnreadTotals: vi.fn(async () => ({ messages: 0, conversations: 0 })),
    setThreadArchived: vi.fn(async () => true),
    findConversation: vi.fn(async () => null),
    findParticipants: vi.fn(async () => []),
    findDirectPeer: vi.fn(async () => null),
    findThreadIdByDirectKey: vi.fn(async () => null),
    resolveActiveDirectPeers: vi.fn(async () => new Map<string, string>()),
    findAgentThreadId: vi.fn(async () => null),
    findActiveAgentThreadId: vi.fn(async () => null),
    countAssistantThreads: vi.fn(async () => 0),
    createConversation: vi.fn(async () => ({
      id: 'c-1',
      kind: 'direct',
      title: null,
      status: 'requested',
      createdBy: me,
      lastMessageAt: null,
      createdAt: '2026-11-01T10:00:00.000Z',
    })),
    addParticipant: vi.fn(async () => undefined),
    ensureOwnerParticipant: vi.fn(async () => undefined),
    setParticipantStatus: vi.fn(async () => undefined),
    setLastRead: vi.fn(async () => undefined),
    findMessages: vi.fn(async () => []),
    findMessagesByIds: vi.fn(async () => []),
    findMessageVisual: vi.fn(async () => null),
    findAttachments: vi.fn(async () => []),
    insertMessage: vi.fn(async () => ({
      record: {
        id: 'm-1',
        conversationId: 'c-1',
        senderId: me,
        senderKind: 'user' as const,
        body: 'مرحباً',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-11-01T10:05:00.000Z',
        clientId: null,
      },
      attachmentFailure: null,
    })),
    insertForwardedMessage: vi.fn(async () => ({
      record: {
        id: 'f-1',
        conversationId: 'c-2',
        senderId: me,
        senderKind: 'user' as const,
        body: null,
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-11-01T10:05:00.000Z',
        clientId: null,
        forwardedFromId: 'm-1',
        forwardedFromKind: 'user' as const,
        forwardedFromUserId: me,
        forwardedSpecialistKey: null,
      },
      attachmentFailure: null,
    })),
    findAttachmentInConversation: vi.fn(async () => null),
    findAttachmentsInConversation: vi.fn(async () => []),
    attachmentAllowance: vi.fn(async () => ({
      fileBytes: 10 * 1024 * 1024,
      todayUsedBytes: 0,
      todayLimitBytes: 50 * 1024 * 1024,
      totalUsedBytes: 0,
      totalLimitBytes: 100 * 1024 * 1024,
      projectUsedBytes: 0,
      projectLimitBytes: 500 * 1024 * 1024,
    })),
    updateMessageBody: vi.fn(async () => null),
    tombstoneMessage: vi.fn(async () => true),
    reportConversation: vi.fn(async () => 'r-1'),
    withdrawRequest: vi.fn(async () => undefined),
    requestThread: vi.fn(async () => false),
    blockUser: vi.fn(async () => undefined),
    unblockUser: vi.fn(async () => undefined),
    findBlockedIds: vi.fn(async () => []),
    blockedAmong: vi.fn(async () => []),
    ...overrides,
  };

  const deps: ChatServiceDeps = {
    users: {
      getById: vi.fn(async (id: string) => (id === peerId ? peerUser : null)),
      getByUsername: vi.fn(async (username: string) =>
        username === peerUser.username ? peerUser : null
      ),
      getMany: vi.fn(async () => [peerUser]),
      search: vi.fn(async () => [peerUser]),
    },
    checkRateLimit: vi.fn(async () => true),
    attachments: {
      signedUrl: vi.fn(async () => 'https://storage.test/signed'),
      download: vi.fn(async () => new Uint8Array()),
      upload: vi.fn(async () => true),
      remove: vi.fn(async () => undefined),
    },
    ...depOverrides,
  };

  return { repository, deps, service: new ChatService(repository, deps) };
}

describe('ChatService.startDirect', () => {
  it('answers with the thread that already exists for the pair', async () => {
    const { repository, service } = makeRepository({
      findThreadIdByDirectKey: vi.fn(async () => 'c-existing'),
    });

    await expect(service.startDirect(me, peerId)).resolves.toEqual({
      conversationId: 'c-existing',
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('refuses a conversation with yourself before any write', async () => {
    const { repository, service } = makeRepository();

    await expect(service.startDirect(me, me)).rejects.toBeInstanceOf(ChatError);
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('refuses a peer the caller has blocked', async () => {
    const { repository, service } = makeRepository({
      blockedAmong: vi.fn(async () => [peerId]),
    });

    await expect(service.startDirect(me, peerId)).rejects.toMatchObject({ status: 403 });
    expect(repository.blockedAmong).toHaveBeenCalledWith(me, [peerId]);
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('refuses a peer who has blocked the caller', async () => {
    const { repository, service } = makeRepository({
      blockedAmong: vi.fn(async () => [peerId]),
    });

    await expect(service.startDirect(me, peerId)).rejects.toMatchObject({ status: 403 });
    expect(repository.blockedAmong).toHaveBeenCalledWith(me, [peerId]);
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('opens the thread as a request: the caller active, the peer pending', async () => {
    const { repository, service } = makeRepository();

    const result = await service.startDirect(me, peerId);

    expect(result.conversationId).toBe('c-1');
    expect(repository.addParticipant).toHaveBeenNthCalledWith(1, {
      conversationId: 'c-1',
      userId: me,
      role: 'owner',
      status: 'active',
    });
    expect(repository.addParticipant).toHaveBeenNthCalledWith(2, {
      conversationId: 'c-1',
      userId: peerId,
      status: 'requested',
      invitedBy: me,
    });
  });

  it('tells the peer a request is waiting', async () => {
    const notify = vi.fn(async () => undefined);
    const { service } = makeRepository(
      {},
      {
        notify,
        users: {
          getById: vi.fn(async (id: string) =>
            id === me ? { ...peerUser, id: me, username: 'ahmad', name: 'أحمد' } : peerUser
          ),
          getByUsername: vi.fn(async () => peerUser),
          getMany: vi.fn(async () => [peerUser]),
          search: vi.fn(async () => [peerUser]),
        },
      }
    );

    await service.startDirect(me, peerId);

    expect(notify).toHaveBeenCalledWith({
      user_id: peerId,
      type: 'chat_request',
      title: 'طلب محادثة',
      body: 'أحمد يريد بدء محادثة معك',
      metadata: { conversationId: 'c-1' },
    });
  });

  it('reopens a closed thread instead of opening a second one, and notifies', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findThreadIdByDirectKey: vi.fn(async () => 'c-closed'),
        requestThread: vi.fn(async () => true),
      },
      { notify }
    );

    await expect(service.startDirect(me, peerId)).resolves.toEqual({
      conversationId: 'c-closed',
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the existing thread was already open', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findThreadIdByDirectKey: vi.fn(async () => 'c-open'),
        requestThread: vi.fn(async () => false),
      },
      { notify }
    );

    await service.startDirect(me, peerId);

    expect(repository.requestThread).toHaveBeenCalledWith('c-open');
    expect(notify).not.toHaveBeenCalled();
  });

  it('asks again on the declined thread instead of opening a second one', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findThreadIdByDirectKey: vi.fn(async () => 'c-declined'),
        requestThread: vi.fn(async () => true),
      },
      { notify }
    );

    await expect(service.startDirect(me, peerId)).resolves.toEqual({
      conversationId: 'c-declined',
    });
    expect(repository.findThreadIdByDirectKey).toHaveBeenCalledWith([me, peerId].sort().join('|'));
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('asks again on a withdrawn thread, whose pair key outlives the roster', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findThreadIdByDirectKey: vi.fn(async () => 'c-withdrawn'),
        requestThread: vi.fn(async () => true),
      },
      { notify }
    );

    await expect(service.startDirect(me, peerId)).resolves.toEqual({
      conversationId: 'c-withdrawn',
    });
    expect(repository.findThreadIdByDirectKey).toHaveBeenCalledWith([me, peerId].sort().join('|'));
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: peerId, metadata: { conversationId: 'c-withdrawn' } })
    );
  });
});

describe('ChatService.startAssistantThread', () => {
  const agentRow = {
    id: 'a-1',
    kind: 'agent',
    title: null,
    status: 'active',
    createdBy: me,
    lastMessageAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
  };

  it('answers the member’s general thread without opening a second one', async () => {
    const { repository, service } = makeRepository({
      findAgentThreadId: vi.fn(async () => 'a-existing'),
    });

    await expect(service.startAssistantThread(me, null)).resolves.toEqual({
      conversationId: 'a-existing',
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(repository.ensureOwnerParticipant).toHaveBeenCalledWith('a-existing', me);
  });

  it('reads the member’s general thread without creating or reopening one', async () => {
    const { repository, service } = makeRepository({
      findAgentThreadId: vi.fn(async () => 'a-existing'),
    });

    await expect(service.assistantThreadId(me)).resolves.toBe('a-existing');
    expect(repository.findAgentThreadId).toHaveBeenCalledWith(me);
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(repository.ensureOwnerParticipant).not.toHaveBeenCalled();
  });

  it('opens the general thread on the first visit, with the member as its owner', async () => {
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => agentRow),
    });

    await expect(service.startAssistantThread(me, null)).resolves.toEqual({
      conversationId: 'a-1',
    });

    expect(repository.createConversation).toHaveBeenCalledWith({
      kind: 'agent',
      createdBy: me,
      specialistKey: null,
      title: null,
      status: 'active',
    });
    expect(repository.addParticipant).toHaveBeenCalledWith({
      conversationId: 'a-1',
      userId: me,
      role: 'owner',
      status: 'active',
    });
    expect(repository.ensureOwnerParticipant).not.toHaveBeenCalled();
  });

  it('answers the general thread a concurrent open created, and ensures its own roster row', async () => {
    const { repository, service } = makeRepository({
      findAgentThreadId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('a-winner'),
      createConversation: vi.fn(async () => {
        throw new AgentThreadExistsError();
      }),
    });

    await expect(service.startAssistantThread(me, null)).resolves.toEqual({
      conversationId: 'a-winner',
    });
    expect(repository.ensureOwnerParticipant).toHaveBeenCalledWith('a-winner', me);
    expect(repository.addParticipant).not.toHaveBeenCalled();
  });

  it('does not read a conflict into another failure', async () => {
    const failure = new Error('the database is unavailable');
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => {
        throw failure;
      }),
    });

    await expect(service.startAssistantThread(me, null)).rejects.toBe(failure);
    expect(repository.ensureOwnerParticipant).not.toHaveBeenCalled();
  });

  it('titles the first specialist thread from the catalogue name', async () => {
    const { repository, service } = makeRepository(
      { createConversation: vi.fn(async () => agentRow) },
      { specialists: { nameFor: () => ({ nameAr: 'طبيب أسنان', retired: false }) } }
    );

    await expect(service.startAssistantThread(me, 'dentist')).resolves.toEqual({
      conversationId: 'a-1',
    });
    expect(repository.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ specialistKey: 'dentist', title: 'طبيب أسنان' })
    );
  });

  it('counts a retired entry as a name and numbers the next thread with ASCII digits', async () => {
    const { repository, service } = makeRepository(
      {
        countAssistantThreads: vi.fn(async () => 1),
        createConversation: vi.fn(async () => agentRow),
      },
      { specialists: { nameFor: () => ({ nameAr: 'طبيب أسنان', retired: true }) } }
    );

    await service.startAssistantThread(me, 'dentist');
    expect(repository.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'طبيب أسنان — 2' })
    );
  });

  it('names a thread with no catalogue entry and keeps the title inside 80 characters', async () => {
    const { repository, service } = makeRepository(
      {
        countAssistantThreads: vi.fn(async () => 1000),
        createConversation: vi.fn(async () => agentRow),
      },
      { specialists: { nameFor: () => ({ nameAr: 'مختص'.repeat(40), retired: false }) } }
    );

    await service.startAssistantThread(me, 'unknown');
    const title = vi.mocked(repository.createConversation).mock.calls[0]?.[0].title ?? '';
    expect(Array.from(title).length).toBeLessThanOrEqual(80);
    expect(title).toMatch(/[0-9]$/);
  });

  it('refuses a coding specialist before its GitHub connection exists (#2016)', async () => {
    const { repository, service } = makeRepository(
      { createConversation: vi.fn(async () => agentRow) },
      {
        specialists: {
          nameFor: () => ({ nameAr: 'مطور ويب', retired: false }),
          canStart: async () => 'يتطلب ربط GitHub',
        },
      }
    );

    await expect(service.startAssistantThread(me, 'web-developer')).rejects.toMatchObject({
      status: 409,
      message: 'يتطلب ربط GitHub',
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(repository.countAssistantThreads).not.toHaveBeenCalled();
  });

  it('opens the coding thread once the connection exists (#2016)', async () => {
    const { repository, service } = makeRepository(
      { createConversation: vi.fn(async () => agentRow) },
      {
        specialists: {
          nameFor: () => ({ nameAr: 'مطور ويب', retired: false }),
          canStart: async () => null,
        },
      }
    );

    await expect(service.startAssistantThread(me, 'web-developer')).resolves.toEqual({
      conversationId: 'a-1',
    });
    expect(repository.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ specialistKey: 'web-developer' })
    );
  });

  it('refuses a wave-3 specialist until its app is connected (#2018)', async () => {
    const { repository, service } = makeRepository(
      { createConversation: vi.fn(async () => agentRow) },
      {
        specialists: {
          nameFor: () => ({ nameAr: 'مدقق أمن الشيفرة المولّدة', retired: false }),
          canStart: async () => 'يتطلب ربط Supabase',
        },
      }
    );

    await expect(
      service.startAssistantThread(me, 'security-ai-generated-code-auditor')
    ).rejects.toMatchObject({ status: 409, message: 'يتطلب ربط Supabase' });
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(repository.countAssistantThreads).not.toHaveBeenCalled();
  });

  it('answers a full plan with the cap in the refusal sentence', async () => {
    const { service } = makeRepository({
      createConversation: vi.fn(async () => {
        throw new AgentThreadCapError(20);
      }),
    });

    await expect(service.startAssistantThread(me, 'dentist')).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('20'),
    });
  });
});

describe('ChatService.startGroup', () => {
  const groupRow = {
    id: 'g-1',
    kind: 'group',
    title: 'فريق التصميم',
    status: 'active',
    createdBy: me,
    lastMessageAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
  };

  it('opens the group on its creator and invites everyone else', async () => {
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => groupRow),
    });

    await expect(
      service.startGroup(me, { title: 'فريق التصميم', memberIds: [peerId] })
    ).resolves.toEqual({ conversationId: 'g-1' });

    expect(repository.createConversation).toHaveBeenCalledWith({
      kind: 'group',
      title: 'فريق التصميم',
      createdBy: me,
      status: 'active',
    });
    expect(repository.addParticipant).toHaveBeenNthCalledWith(1, {
      conversationId: 'g-1',
      userId: me,
      role: 'owner',
      status: 'active',
    });
    expect(repository.addParticipant).toHaveBeenNthCalledWith(2, {
      conversationId: 'g-1',
      userId: peerId,
      status: 'invited',
      invitedBy: me,
    });
  });

  it('drops the creator and repeated ids before writing', async () => {
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => groupRow),
    });

    await service.startGroup(me, { title: 'فريق التصميم', memberIds: [me, peerId, peerId] });

    // The creator's own row, then one invite — not three writes.
    expect(repository.addParticipant).toHaveBeenCalledTimes(2);
  });

  it('refuses a group with nobody else in it', async () => {
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => groupRow),
    });

    await expect(service.startGroup(me, { title: 'فريق', memberIds: [me] })).rejects.toMatchObject({
      status: 400,
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('refuses a member the directory does not verify', async () => {
    const { repository, service } = makeRepository({
      createConversation: vi.fn(async () => groupRow),
    });

    await expect(
      service.startGroup(me, {
        title: 'فريق',
        memberIds: ['9c2a7c1e-1f2b-4a3c-8d4e-5f6a7b8c9d0e'],
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });
});

describe('ChatService.addMembers', () => {
  const group = {
    id: 'g-1',
    kind: 'group',
    title: 'فريق التصميم',
    status: 'active',
    createdBy: me,
    lastMessageAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
  };

  const participant = (userId: string, status: string) => ({
    conversationId: 'g-1',
    userId,
    role: userId === me ? 'owner' : 'member',
    status,
    lastReadAt: null,
    joinedAt: null,
  });

  it('invites only the ids that are not in the roster already', async () => {
    const { repository, service } = makeRepository({
      findConversation: vi.fn(async () => group),
      findParticipants: vi.fn(async () => [
        participant(me, 'active'),
        participant(peerId, 'active'),
      ]),
    });

    await expect(service.addMembers(me, 'g-1', [peerId])).rejects.toMatchObject({ status: 409 });
    expect(repository.addParticipant).not.toHaveBeenCalled();
  });

  it('refuses a caller who is not an active member', async () => {
    const { repository, service } = makeRepository({
      findConversation: vi.fn(async () => group),
      findParticipants: vi.fn(async () => [participant(me, 'invited')]),
    });

    await expect(service.addMembers(me, 'g-1', [peerId])).rejects.toMatchObject({ status: 403 });
    expect(repository.addParticipant).not.toHaveBeenCalled();
  });

  it('refuses a thread that is not a group', async () => {
    const { repository, service } = makeRepository({
      findConversation: vi.fn(async () => ({ ...group, kind: 'direct' })),
    });

    await expect(service.addMembers(me, 'g-1', [peerId])).rejects.toMatchObject({ status: 404 });
    expect(repository.addParticipant).not.toHaveBeenCalled();
  });

  it('names a full room instead of a server failure', async () => {
    const { service } = makeRepository({
      findConversation: vi.fn(async () => group),
      findParticipants: vi.fn(async () => [participant(me, 'active')]),
      addParticipant: vi.fn(async () => {
        throw new ChatThreadFullError();
      }),
    });

    await expect(service.addMembers(me, 'g-1', [peerId])).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('32'),
    });
  });
});

describe('ChatService.withdraw', () => {
  it('closes a request for both sides', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-1',
          userId: me,
          role: 'owner',
          status: 'active',
          lastReadAt: null,
          joinedAt: null,
        },
        {
          conversationId: 'c-1',
          userId: peerId,
          role: 'member',
          status: 'requested',
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await service.withdraw(me, 'c-1');

    expect(repository.withdrawRequest).toHaveBeenCalledWith('c-1');
  });

  it('refuses once the request was answered', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-1',
          userId: me,
          role: 'owner',
          status: 'active',
          lastReadAt: null,
          joinedAt: null,
        },
        {
          conversationId: 'c-1',
          userId: peerId,
          role: 'member',
          status: 'active',
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await expect(service.withdraw(me, 'c-1')).rejects.toMatchObject({ status: 409 });
    expect(repository.withdrawRequest).not.toHaveBeenCalled();
  });
});

describe('ChatService.reopen', () => {
  it('asks again on a declined thread and tells the peer', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findConversation: vi.fn(async () => ({
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'declined',
          createdBy: me,
          lastMessageAt: null,
          createdAt: '2026-11-01T10:00:00.000Z',
        })),
        findDirectPeer: vi.fn(async () => peerId),
        requestThread: vi.fn(async () => true),
      },
      { notify }
    );

    await service.reopen(me, 'c-1');

    expect(repository.findDirectPeer).toHaveBeenCalledWith('c-1');
    // The roster hides a `left` caller's peers; the reopen must not read it.
    expect(repository.findParticipants).not.toHaveBeenCalled();
    expect(repository.requestThread).toHaveBeenCalledWith('c-1');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('refuses a thread whose peer cannot be read', async () => {
    const notify = vi.fn(async () => undefined);
    const { repository, service } = makeRepository(
      {
        findConversation: vi.fn(async () => ({
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'declined',
          createdBy: me,
          lastMessageAt: null,
          createdAt: '2026-11-01T10:00:00.000Z',
        })),
        findDirectPeer: vi.fn(async () => null),
      },
      { notify }
    );

    await expect(service.reopen(me, 'c-1')).rejects.toMatchObject({ status: 403 });
    expect(repository.requestThread).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('refuses a thread that is still open', async () => {
    const { repository, service } = makeRepository({
      findConversation: vi.fn(async () => ({
        id: 'c-1',
        kind: 'direct',
        title: null,
        status: 'active',
        createdBy: me,
        lastMessageAt: null,
        createdAt: '2026-11-01T10:00:00.000Z',
      })),
    });

    await expect(service.reopen(me, 'c-1')).rejects.toMatchObject({ status: 409 });
    expect(repository.requestThread).not.toHaveBeenCalled();
  });
});

describe('ChatService.setArchived', () => {
  it('archives a thread the caller is an active member of', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      setThreadArchived: vi.fn(async () => true),
    });

    await service.setArchived(me, 'c-1', true);

    expect(repository.setThreadArchived).toHaveBeenCalledWith('c-1', true);
  });

  it('restores a thread by clearing the stamp', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      setThreadArchived: vi.fn(async () => true),
    });

    await service.setArchived(me, 'c-1', false);

    expect(repository.setThreadArchived).toHaveBeenCalledWith('c-1', false);
  });

  it('refuses a thread the caller has not joined', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => [
        { ...myMembership[0]!, status: 'requested', role: 'member' },
      ]),
    });

    await expect(service.setArchived(me, 'c-1', true)).rejects.toMatchObject({ status: 403 });
    expect(repository.setThreadArchived).not.toHaveBeenCalled();
  });

  it('answers 404 when the thread vanished between the check and the write', async () => {
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      setThreadArchived: vi.fn(async () => false),
    });

    await expect(service.setArchived(me, 'c-1', true)).rejects.toMatchObject({ status: 404 });
  });
});

describe('ChatService.listBlocked', () => {
  it('answers the blocked members with their public face', async () => {
    const { service } = makeRepository({ findBlockedIds: vi.fn(async () => [peerId]) });

    await expect(service.listBlocked(me)).resolves.toEqual([
      {
        id: peerId,
        username: 'sara',
        name: 'سارة',
        avatarUrl: null,
        verified: true,
        lastSeenAt: null,
        gender: null,
      },
    ]);
  });
});

describe('ChatService.preview', () => {
  it('answers the member and the thread the pair already has', async () => {
    const { repository, service } = makeRepository({
      findThreadIdByDirectKey: vi.fn(async () => 'c-1'),
    });

    await expect(service.preview(me, '@sara')).resolves.toEqual({
      peer: {
        id: peerId,
        username: 'sara',
        name: 'سارة',
        avatarUrl: null,
        verified: true,
        lastSeenAt: null,
        gender: null,
      },
      conversationId: 'c-1',
    });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });

  it('answers no thread when the pair has never talked', async () => {
    const { service } = makeRepository();

    await expect(service.preview(me, 'sara')).resolves.toEqual({
      peer: {
        id: peerId,
        username: 'sara',
        name: 'سارة',
        avatarUrl: null,
        verified: true,
        lastSeenAt: null,
        gender: null,
      },
      conversationId: null,
    });
  });

  it('answers the declined thread, whose page still opens', async () => {
    const { service } = makeRepository({
      findThreadIdByDirectKey: vi.fn(async () => 'c-declined'),
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-declined',
          userId: me,
          role: 'owner' as const,
          status: 'active' as const,
          lastReadAt: null,
          joinedAt: null,
        },
        {
          conversationId: 'c-declined',
          userId: peerId,
          role: 'member' as const,
          status: 'declined' as const,
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await expect(service.preview(me, '@sara')).resolves.toEqual({
      peer: {
        id: peerId,
        username: 'sara',
        name: 'سارة',
        avatarUrl: null,
        verified: true,
        lastSeenAt: null,
        gender: null,
      },
      conversationId: 'c-declined',
    });
  });

  it('answers no thread when the caller withdrew it, so the picker can ask again', async () => {
    const { service } = makeRepository({
      findThreadIdByDirectKey: vi.fn(async () => 'c-withdrawn'),
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-withdrawn',
          userId: me,
          role: 'owner' as const,
          status: 'left' as const,
          lastReadAt: null,
          joinedAt: null,
        },
        {
          conversationId: 'c-withdrawn',
          userId: peerId,
          role: 'member' as const,
          status: 'left' as const,
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await expect(service.preview(me, '@sara')).resolves.toEqual({
      peer: {
        id: peerId,
        username: 'sara',
        name: 'سارة',
        avatarUrl: null,
        verified: true,
        lastSeenAt: null,
        gender: null,
      },
      conversationId: null,
    });
  });

  it('refuses a handle the directory does not have', async () => {
    const { service } = makeRepository(
      {},
      {
        users: {
          getById: vi.fn(async () => null),
          getByUsername: vi.fn(async () => null),
          getMany: vi.fn(async () => []),
          search: vi.fn(async () => []),
        },
      }
    );

    await expect(service.preview(me, 'nobody')).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a hidden member, whose profile is not reachable either', async () => {
    const { repository, service } = makeRepository(
      {},
      {
        users: {
          getById: vi.fn(async () => null),
          getByUsername: vi.fn(async () => ({ ...peerUser, is_hidden: true })),
          getMany: vi.fn(async () => []),
          search: vi.fn(async () => []),
        },
      }
    );

    await expect(service.preview(me, '@sara')).rejects.toMatchObject({ status: 404 });
    expect(repository.createConversation).not.toHaveBeenCalled();
  });
});

describe('ChatService.respond', () => {
  it('refuses when nothing is waiting on the caller', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-1',
          userId: me,
          role: 'owner',
          status: 'active',
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await expect(service.respond(me, 'c-1', 'accept')).rejects.toMatchObject({ status: 409 });
    expect(repository.setParticipantStatus).not.toHaveBeenCalled();
  });

  it('accepts a request by activating the caller', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => [
        {
          conversationId: 'c-1',
          userId: me,
          role: 'member',
          status: 'requested',
          lastReadAt: null,
          joinedAt: null,
        },
      ]),
    });

    await service.respond(me, 'c-1', 'accept');
    expect(repository.setParticipantStatus).toHaveBeenCalledWith('c-1', me, 'active');
  });
});

describe('ChatService.leave', () => {
  const activeMembership = [
    {
      conversationId: 'c-1',
      userId: me,
      role: 'owner' as const,
      status: 'active' as const,
      lastReadAt: null,
      joinedAt: null,
    },
  ];

  /**
   * A direct thread has no one-sided exit: its pair declines or withdraws before
   * acceptance and blocks after it. A lone `left` left the peer writing into a
   * thread nobody could read and the leaver with one they could not reopen (#842).
   */
  it('refuses to leave a direct thread and writes nothing', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => activeMembership),
      findConversation: vi.fn(async () => ({
        id: 'c-1',
        kind: 'direct',
        title: null,
        status: 'active',
        createdBy: me,
        lastMessageAt: null,
        createdAt: '2026-11-01T10:00:00.000Z',
      })),
    });

    await expect(service.leave(me, 'c-1')).rejects.toMatchObject({
      status: 409,
      message: 'لا يمكن مغادرة محادثة مباشرة',
    });
    expect(repository.setParticipantStatus).not.toHaveBeenCalled();
  });

  it('lets a member leave a group thread', async () => {
    const { repository, service } = makeRepository({
      findParticipants: vi.fn(async () => activeMembership),
      findConversation: vi.fn(async () => ({
        id: 'c-1',
        kind: 'group',
        title: 'المجموعة',
        status: 'active',
        createdBy: me,
        lastMessageAt: null,
        createdAt: '2026-11-01T10:00:00.000Z',
      })),
    });

    await service.leave(me, 'c-1');

    expect(repository.setParticipantStatus).toHaveBeenCalledWith('c-1', me, 'left');
  });
});

describe('ChatService.sendMessage', () => {
  it('refuses a blank message', async () => {
    const { repository, service } = makeRepository();

    await expect(service.sendMessage(me, 'c-1', { body: '   ' })).rejects.toMatchObject({
      status: 400,
    });
    expect(repository.insertMessage).not.toHaveBeenCalled();
  });

  it('stores the normalised body and stamps the writer as read', async () => {
    const { repository, service } = makeRepository();

    // Escaped: the digit gate refuses the literal form in source (ADR-0054).
    await service.sendMessage(me, 'c-1', { body: `  رقم \u0661\u0662  ` });

    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'رقم 12', senderKind: 'user', senderId: me })
    );
    expect(repository.setLastRead).toHaveBeenCalledWith('c-1', me, expect.any(String));
  });

  it('answers 429 when the rate limit refuses', async () => {
    const { service, deps } = makeRepository();
    (deps.checkRateLimit as ReturnType<typeof vi.fn>).mockResolvedValue(false);

    await expect(service.sendMessage(me, 'c-1', { body: 'مرحباً' })).rejects.toMatchObject({
      status: 429,
    });
  });

  it("carries the writer's own id for the line through to the write (#1033)", async () => {
    const { repository, service } = makeRepository();
    const clientId = '11111111-1111-7111-8111-111111111111';

    await service.sendMessage(me, 'c-1', { body: 'مرحبا', clientId });

    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({ clientId, senderId: me })
    );
  });

  it('writes null for a caller that sends only while online', async () => {
    const { repository, service } = makeRepository();

    await service.sendMessage(me, 'c-1', { body: 'مرحبا' });

    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: null })
    );
  });
});

describe('ChatService.sendMessage — a shared point (ADR-0267)', () => {
  const point = { latitude: 33.513807, longitude: 36.276528, accuracy: 12.4 };

  it('stores the point rounded, with the label the provider resolved', async () => {
    const describe = vi.fn(async () => 'شارع بغداد، دمشق');
    const { repository, service } = makeRepository(
      {},
      { location: { describe, staticMap: vi.fn() } }
    );

    await service.sendMessage(me, 'c-1', { location: point });

    expect(describe).toHaveBeenCalledWith(33.51381, 36.27653);
    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        location: {
          latitude: 33.51381,
          longitude: 36.27653,
          accuracy: 12,
          label: 'شارع بغداد، دمشق',
        },
      })
    );
  });

  it('keeps the point when the label lookup fails', async () => {
    const { repository, service } = makeRepository(
      {},
      {
        location: {
          describe: vi.fn(async () => {
            throw new Error('provider down');
          }),
          staticMap: vi.fn(),
        },
      }
    );

    await service.sendMessage(me, 'c-1', { location: point });

    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { latitude: 33.51381, longitude: 36.27653, accuracy: 12, label: null },
      })
    );
  });

  it('stores the point with no provider configured', async () => {
    const { repository, service } = makeRepository();

    await service.sendMessage(me, 'c-1', { location: point });

    expect(repository.insertMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { latitude: 33.51381, longitude: 36.27653, accuracy: 12, label: null },
      })
    );
  });

  it('answers with the point on the stored message, so the sender draws its card', async () => {
    const { service } = makeRepository(
      {
        // The real repository hands back the row it wrote; the mapper under
        // test is the service's, so this fake has to carry the point the way
        // the row does.
        insertMessage: vi.fn(async (input: InsertMessageInput) => ({
          record: {
            id: 'm-1',
            conversationId: 'c-1',
            senderId: me,
            senderKind: 'user' as const,
            body: input.body,
            replyToId: null,
            editedAt: null,
            deletedAt: null,
            createdAt: '2026-11-01T10:05:00.000Z',
            clientId: input.clientId ?? null,
            location: input.location ?? null,
          },
          attachmentFailure: null,
        })),
      },
      { location: { describe: vi.fn(async () => 'شارع بغداد، دمشق'), staticMap: vi.fn() } }
    );

    const message = await service.sendMessage(me, 'c-1', { location: point });

    expect(message.location).toEqual({
      latitude: 33.51381,
      longitude: 36.27653,
      accuracy: 12,
      label: 'شارع بغداد، دمشق',
    });
  });
});

describe('ChatService.locationMap (ADR-0267)', () => {
  const stored = { latitude: 33.51381, longitude: 36.27653, accuracy: 8, label: 'دمشق' };
  const record = {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: me,
    senderKind: 'user' as const,
    body: null,
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-01T10:05:00.000Z',
    clientId: null,
    location: stored,
  };

  it('draws the stored point of the message, never the query', async () => {
    const staticMap = vi.fn(async () => ({
      bytes: new Uint8Array([1, 2]),
      contentType: 'image/png',
    }));
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findMessagesByIds: vi.fn(async () => [record]),
      },
      { location: { describe: vi.fn(), staticMap } }
    );

    const map = await service.locationMap(me, {
      conversationId: 'c-1',
      messageId: 'm-1',
      latitude: 1,
      longitude: 2,
    });

    expect(staticMap).toHaveBeenCalledWith(33.51381, 36.27653, undefined);
    expect(map.contentType).toBe('image/png');
  });

  it('answers 404 for a message of another conversation', async () => {
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findMessagesByIds: vi.fn(async () => [{ ...record, conversationId: 'c-2' }]),
      },
      { location: { describe: vi.fn(), staticMap: vi.fn() } }
    );

    await expect(
      service.locationMap(me, { conversationId: 'c-1', messageId: 'm-1' })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('answers 403 for a caller who is not a member', async () => {
    const { service } = makeRepository({}, { location: { describe: vi.fn(), staticMap: vi.fn() } });

    await expect(
      service.locationMap(me, { conversationId: 'c-1', latitude: 33.5, longitude: 36.2 })
    ).rejects.toMatchObject({ status: 403 });
  });

  it('answers 503 when the deployment has no map key', async () => {
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
    });

    await expect(
      service.locationMap(me, { conversationId: 'c-1', latitude: 33.5, longitude: 36.2 })
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('ChatService.deleteMessage', () => {
  it('tombstones a message of any age', async () => {
    const { repository, service } = makeRepository();

    await service.deleteMessage(me, 'm-old');

    expect(repository.tombstoneMessage).toHaveBeenCalledWith('m-old');
  });

  it('answers a refusal when no row changed', async () => {
    const { service } = makeRepository({
      tombstoneMessage: vi.fn(async () => false),
    });

    await expect(service.deleteMessage(me, 'm-theirs')).rejects.toMatchObject({
      status: 403,
      message: 'لا يمكن حذف هذه الرسالة',
    });
  });
});

describe('ChatService.editMessage', () => {
  it('answers a refusal, not a failure, past the window', async () => {
    const { service } = makeRepository({
      // A guard refusal crosses the repository seam as "no row changed".
      updateMessageBody: vi.fn(async () => null),
    });

    await expect(service.editMessage(me, 'm-old', 'نص')).rejects.toMatchObject({
      status: 403,
      message: 'لا يمكن تعديل هذه الرسالة',
    });
  });
});

const attachmentRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 'a-1',
  messageId: 'm-1',
  uploaderId: me,
  storagePath: 'c-1/u-1/report.pdf',
  fileName: 'report.pdf',
  mimeType: 'application/pdf',
  byteSize: 2048,
  ...overrides,
});

/** A caller who is an active member of `c-1`, which is what every read asserts. */
const myMembership = [
  {
    conversationId: 'c-1',
    userId: me,
    role: 'owner',
    status: 'active',
    lastReadAt: null,
    joinedAt: null,
  },
];

describe('ChatService.deleteMessage attachments', () => {
  it('removes every attachment object of the message, whoever uploaded it', async () => {
    const remove = vi.fn(async () => undefined);
    const { service } = makeRepository(
      {
        findAttachments: vi.fn(async () => [
          attachmentRecord(),
          attachmentRecord({
            id: 'a-2',
            uploaderId: peerId,
            storagePath: 'c-1/u-2/theirs.png',
          }),
        ]),
        tombstoneMessage: vi.fn(async () => true),
      },
      {
        attachments: {
          signedUrl: vi.fn(async () => null),
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove,
        },
      }
    );

    await service.deleteMessage(me, 'm-1');

    // The tombstone decides who may remove the line; its files go with it.
    expect(remove).toHaveBeenCalledWith(['c-1/u-1/report.pdf', 'c-1/u-2/theirs.png']);
  });
});

describe('ChatService.sendMessage attachments', () => {
  it('tombstones the message and names the quota when the rows are refused', async () => {
    const { service, repository } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        attachmentFailure: { code: '53400', message: 'chat attachment daily allowance reached' },
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-1/u-1/report.pdf',
            fileName: 'report.pdf',
            mimeType: 'application/pdf',
            byteSize: 2048,
          },
        ],
      })
    ).rejects.toMatchObject({
      status: 429,
      message: 'بلغت حدّ المرفقات اليوم، يعود غداً',
    });

    // No message that claims files it does not have.
    expect(repository.tombstoneMessage).toHaveBeenCalledWith('m-9');
  });

  it('answers the project wall as its own sentence', async () => {
    const { service } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        attachmentFailure: { code: '53400', message: 'chat attachment project storage is full' },
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-1/u-1/report.pdf',
            fileName: 'report.pdf',
            mimeType: 'application/pdf',
            byteSize: 2048,
          },
        ],
      })
    ).rejects.toMatchObject({
      status: 409,
      message: 'مساحة مرفقات الموقع ممتلئة، حاول لاحقاً',
    });
  });

  it('refuses a send whose object Storage cannot measure (#1077)', async () => {
    const { service, repository } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        // The trigger measured the object instead of believing the declared
        // 2048, and Storage could not name it: a permanent refusal, never a row
        // the caps cannot account for.
        attachmentFailure: { code: '53400', message: 'chat attachment size is unknown' },
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-1/u-1/report.pdf',
            fileName: 'report.pdf',
            mimeType: 'application/pdf',
            byteSize: 2048,
          },
        ],
      })
    ).rejects.toMatchObject({ status: 409, message: 'تعذّر إرسال الرسالة' });

    expect(repository.tombstoneMessage).toHaveBeenCalledWith('m-9');
  });

  it('refuses a voice note the stored object says is over ten minutes', async () => {
    const { service, repository } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        // The declared size can lie; the trigger measured the object. The
        // ten-minute bound is the recorder's, enforced on the WAV itself.
        attachmentFailure: { code: '53400', message: 'chat voice note is too long' },
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-1/u-1/file.wav',
            fileName: 'voice-note.wav',
            mimeType: 'audio/wav',
            byteSize: 2048,
          },
        ],
      })
    ).rejects.toMatchObject({
      status: 422,
      message: 'الرسالة الصوتية تتجاوز 10 دقائق',
    });

    expect(repository.tombstoneMessage).toHaveBeenCalledWith('m-9');
  });

  it('answers the too-large refusal with the one copy sentence and the live cap (#1805)', async () => {
    const { service, repository } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        attachmentFailure: { code: '53400', message: 'chat attachment file is too large' },
      })),
      attachmentAllowance: vi.fn(async () => ({
        fileBytes: 8 * 1024 * 1024,
        todayUsedBytes: 0,
        todayLimitBytes: 50 * 1024 * 1024,
        totalUsedBytes: 0,
        totalLimitBytes: 100 * 1024 * 1024,
        projectUsedBytes: 0,
        projectLimitBytes: 500 * 1024 * 1024,
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-1/u-1/report.pdf',
            fileName: 'report.pdf',
            mimeType: 'application/pdf',
            byteSize: 9 * 1024 * 1024,
          },
        ],
      })
    ).rejects.toMatchObject({
      status: 413,
      message: copy.strings.tooLarge.replace('{size}', '8.0 م.ب'),
    });

    expect(repository.tombstoneMessage).toHaveBeenCalledWith('m-9');
  });

  it('names a path the guard refused as a policy answer', async () => {
    const { service } = makeRepository({
      insertMessage: vi.fn(async () => ({
        record: {
          id: 'm-9',
          conversationId: 'c-1',
          senderId: me,
          senderKind: 'user' as const,
          body: null,
          replyToId: null,
          editedAt: null,
          deletedAt: null,
          createdAt: '2026-11-01T10:05:00.000Z',
          clientId: null,
        },
        attachmentFailure: {
          code: '42501',
          message: 'an attachment lives in its conversation folder',
        },
      })),
    });

    await expect(
      service.sendMessage(me, 'c-1', {
        attachments: [
          {
            storagePath: 'c-2/u-1/report.pdf',
            fileName: 'report.pdf',
            mimeType: 'application/pdf',
            byteSize: 2048,
          },
        ],
      })
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('ChatService.attachmentUrl', () => {
  it('serves a PDF as a download and leaves an image inline', async () => {
    const signedUrl = vi.fn(async () => 'https://storage.test/signed');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentInConversation: vi.fn(async () => attachmentRecord()),
      },
      {
        attachments: {
          signedUrl,
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove: vi.fn(async () => undefined),
        },
      }
    );

    const file = await service.attachmentUrl(me, 'c-1', 'a-1');
    expect(file.inline).toBe(false);
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/report.pdf', 'report.pdf');
  });

  it('treats an SVG as a file, never a drawing', async () => {
    const signedUrl = vi.fn(async () => 'https://storage.test/signed');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentInConversation: vi.fn(async () =>
          attachmentRecord({ fileName: 'logo.svg', mimeType: 'image/svg+xml' })
        ),
      },
      {
        attachments: {
          signedUrl,
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove: vi.fn(async () => undefined),
        },
      }
    );

    const file = await service.attachmentUrl(me, 'c-1', 'a-1');
    expect(file.inline).toBe(false);
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/report.pdf', 'logo.svg');
  });

  it('answers 404 for an attachment the caller cannot read', async () => {
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      findAttachmentInConversation: vi.fn(async () => null),
    });

    await expect(service.attachmentUrl(me, 'c-1', 'a-theirs')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('forces an attachment disposition for an inline image on an explicit download', async () => {
    const signedUrl = vi.fn(async () => 'https://storage.test/signed');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentInConversation: vi.fn(async () =>
          attachmentRecord({
            storagePath: 'c-1/u-1/photo.png',
            fileName: 'photo.png',
            mimeType: 'image/png',
          })
        ),
      },
      {
        attachments: {
          signedUrl,
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove: vi.fn(async () => undefined),
        },
      }
    );

    const file = await service.attachmentUrl(me, 'c-1', 'a-1', true);

    expect(file.inline).toBe(false);
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/photo.png', 'photo.png');
  });
});

describe('ChatService.mediaUrl', () => {
  it('signs a generated file for download with a printable leaf name', async () => {
    const signedUrl = vi.fn(async () => 'https://storage.test/signed');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
      },
      {
        attachments: {
          signedUrl,
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove: vi.fn(async () => undefined),
        },
      }
    );

    await expect(
      service.mediaUrl(me, 'c-1', 'c-1/u-1/generated.png', '../folder/تقرير.pdf')
    ).resolves.toBe('https://storage.test/signed');
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/generated.png', 'تقرير.pdf');
  });

  it('leaves generated media inline when no download name is asked for', async () => {
    const signedUrl = vi.fn(async () => 'https://storage.test/signed');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
      },
      {
        attachments: {
          signedUrl,
          download: vi.fn(async () => null),
          upload: vi.fn(async () => true),
          remove: vi.fn(async () => undefined),
        },
      }
    );

    await service.mediaUrl(me, 'c-1', 'c-1/u-1/generated.png');

    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/generated.png', null);
  });
});

describe('ChatService.attachmentUrls', () => {
  const storage = (
    signedUrl: (path: string, download: string | null) => Promise<string | null>
  ) => ({
    attachments: {
      signedUrl,
      download: vi.fn(async () => null),
      upload: vi.fn(async () => true),
      remove: vi.fn(async () => undefined),
    },
  });

  it('signs a page together, with the single read’s own inline rule (#2302)', async () => {
    const signedUrl = vi.fn(async (_path: string, _download: string | null) => 'https://s/url');
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentsInConversation: vi.fn(async () => [
          attachmentRecord(),
          attachmentRecord({
            id: 'a-2',
            storagePath: 'c-1/u-1/photo.png',
            fileName: 'photo.png',
            mimeType: 'image/png',
          }),
        ]),
      },
      storage(signedUrl)
    );

    const files = await service.attachmentUrls(me, 'c-1', ['a-1', 'a-2']);

    expect(files.map((file) => file.id)).toEqual(['a-1', 'a-2']);
    expect(files[0]?.inline).toBe(false);
    expect(files[1]?.inline).toBe(true);
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/report.pdf', 'report.pdf');
    expect(signedUrl).toHaveBeenCalledWith('c-1/u-1/photo.png', null);
  });

  it('asks the thread once for the ids, without repeating one', async () => {
    const findAttachmentsInConversation = vi.fn(async () => [attachmentRecord()]);
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentsInConversation,
      },
      storage(vi.fn(async () => 'https://s/url'))
    );

    await service.attachmentUrls(me, 'c-1', ['a-1', 'a-1']);

    expect(findAttachmentsInConversation).toHaveBeenCalledTimes(1);
    expect(findAttachmentsInConversation).toHaveBeenCalledWith('c-1', ['a-1']);
  });

  it('answers only the files it could sign', async () => {
    const { service } = makeRepository(
      {
        findParticipants: vi.fn(async () => myMembership),
        findAttachmentsInConversation: vi.fn(async () => [
          attachmentRecord(),
          attachmentRecord({ id: 'a-2', storagePath: 'c-1/u-1/photo.png' }),
        ]),
      },
      storage(
        vi.fn(async (path: string) => (path === 'c-1/u-1/report.pdf' ? null : 'https://s/url'))
      )
    );

    const files = await service.attachmentUrls(me, 'c-1', ['a-1', 'a-2']);

    expect(files.map((file) => file.id)).toEqual(['a-2']);
  });

  it('refuses a caller who is not a member before it reads anything', async () => {
    const findAttachmentsInConversation = vi.fn(async () => []);
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => []),
      findAttachmentsInConversation,
    });

    await expect(service.attachmentUrls(me, 'c-1', ['a-1'])).rejects.toMatchObject({
      status: 403,
    });
    expect(findAttachmentsInConversation).not.toHaveBeenCalled();
  });
});

describe('ChatService.getThread attachments', () => {
  const summary = {
    id: 'c-1',
    kind: 'direct' as const,
    title: null,
    status: 'active' as const,
    createdAt: '2026-11-01T10:00:00.000Z',
    lastMessageAt: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageBody: null,
    lastMessageSenderKind: null,
    lastMessageCreatedAt: null,
    lastMessageHasAttachments: false,
    counterpartId: peerId,
    myStatus: 'active' as const,
    myRole: 'owner' as const,
    myLastReadAt: null,
  };

  const allowance = {
    fileBytes: 10 * 1024 * 1024,
    todayUsedBytes: 1024,
    todayLimitBytes: 50 * 1024 * 1024,
    totalUsedBytes: 2048,
    totalLimitBytes: 100 * 1024 * 1024,
    projectUsedBytes: 4096,
    projectLimitBytes: 500 * 1024 * 1024,
  };

  const shaped = {
    fileBytes: 10 * 1024 * 1024,
    today: { usedBytes: 1024, limitBytes: 50 * 1024 * 1024 },
    total: { usedBytes: 2048, limitBytes: 100 * 1024 * 1024 },
    project: { usedBytes: 4096, limitBytes: 500 * 1024 * 1024 },
  };

  it('still carries the allowances on the default answer, which the app reads', async () => {
    const { service } = makeRepository({
      findThreadSummary: vi.fn(async () => summary),
      findParticipants: vi.fn(async () => myMembership),
      attachmentAllowance: vi.fn(async () => allowance),
    });

    const thread = await service.getThread(me, 'c-1');

    expect(thread?.attachmentQuota).toEqual(shaped);
  });

  /**
   * The whole point of #2325: the site's open reads the header without the
   * composer's meters, so a thread that stages no file pays no allowance read.
   */
  it('reads no allowance when the caller asks for the header without it', async () => {
    const attachmentAllowance = vi.fn(async () => allowance);
    const { service } = makeRepository({
      findThreadSummary: vi.fn(async () => summary),
      findParticipants: vi.fn(async () => myMembership),
      attachmentAllowance,
    });

    const thread = await service.getThread(me, 'c-1', { withQuota: false });

    expect(thread).not.toBeNull();
    expect(thread && 'attachmentQuota' in thread).toBe(false);
    expect(attachmentAllowance).not.toHaveBeenCalled();
  });

  it('reads no allowance when the page carries the header without it', async () => {
    const attachmentAllowance = vi.fn(async () => allowance);
    const { service } = makeRepository({
      findThreadSummary: vi.fn(async () => summary),
      findParticipants: vi.fn(async () => myMembership),
      attachmentAllowance,
    });

    const page = await service.listMessages(me, 'c-1', null, null, true, false);

    expect(page.thread && 'attachmentQuota' in page.thread).toBe(false);
    expect(attachmentAllowance).not.toHaveBeenCalled();
  });

  it('answers the composer’s meters on their own read', async () => {
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      attachmentAllowance: vi.fn(async () => allowance),
    });

    await expect(service.getAttachmentQuota(me, 'c-1')).resolves.toEqual(shaped);
  });

  it('refuses the quota read to a caller who is not a member', async () => {
    const attachmentAllowance = vi.fn(async () => allowance);
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => []),
      attachmentAllowance,
    });

    await expect(service.getAttachmentQuota(me, 'c-1')).rejects.toMatchObject({ status: 403 });
    expect(attachmentAllowance).not.toHaveBeenCalled();
  });
});

describe('ChatService.getThread', () => {
  const summary = {
    id: 'c-1',
    kind: 'direct',
    title: null,
    status: 'active',
    createdAt: '2026-11-01T10:00:00.000Z',
    lastMessageAt: '2026-11-01T10:05:00.000Z',
    unreadCount: 0,
    openActions: 0,
    lastMessageBody: 'مرحباً',
    lastMessageSenderKind: 'user' as const,
    lastMessageCreatedAt: '2026-11-01T10:05:00.000Z',
    lastMessageHasAttachments: false,
    counterpartId: peerId,
    myStatus: 'active',
    myRole: 'owner',
    myLastReadAt: null,
    turnPhase: null,
    archivedAt: null,
  };

  it('reads the conversation by id instead of paging the list', async () => {
    const findThreadSummary = vi.fn(async () => summary);
    const listThreads = vi.fn(async () => []);
    const { service } = makeRepository({
      findThreadSummary,
      listThreads,
      findParticipants: vi.fn(async () => myMembership),
    });

    const thread = await service.getThread(me, 'c-1');

    expect(findThreadSummary).toHaveBeenCalledWith('c-1');
    expect(listThreads).not.toHaveBeenCalled();
    expect(thread).toMatchObject({ id: 'c-1', kind: 'direct', archivedAt: null });
    expect(thread?.me?.userId).toBe(me);
    expect(thread?.canWrite).toBe(true);
  });

  it('answers null without reading a roster the caller cannot see', async () => {
    const findParticipants = vi.fn(async () => []);
    const { service } = makeRepository({
      findThreadSummary: vi.fn(async () => null),
      findParticipants,
    });

    await expect(service.getThread(me, 'c-404')).resolves.toBeNull();
    expect(findParticipants).not.toHaveBeenCalled();
  });
});

describe('ChatService.getThreadForTurn', () => {
  const minted = {
    id: 'c-1',
    kind: 'agent',
    title: null,
    status: 'active',
    createdBy: me,
    lastMessageAt: null,
    archivedAt: null,
    createdAt: '2026-12-11T13:01:00.000Z',
  };

  /**
   * The regression: a draft mints the conversation so its files have an upload
   * path, and the list's projection (`findThreadSummary`) refuses a chat with
   * no visible message. The turn that writes the first message must still find
   * the thread it was started on.
   */
  it('answers a just-minted agent thread that has no message yet', async () => {
    const findThreadSummary = vi.fn(async () => null);
    const { service } = makeRepository({
      findConversation: vi.fn(async () => minted),
      findThreadSummary,
      findParticipants: vi.fn(async () => myMembership),
    });

    await expect(service.getThreadForTurn(me, 'c-1')).resolves.toEqual({ kind: 'agent' });
    expect(findThreadSummary).not.toHaveBeenCalled();
  });

  it('refuses a thread that has been archived', async () => {
    const { service } = makeRepository({
      findConversation: vi.fn(async () => ({
        ...minted,
        archivedAt: '2026-12-11T14:00:00.000Z',
      })),
      findParticipants: vi.fn(async () => myMembership),
    });

    await expect(service.getThreadForTurn(me, 'c-1')).resolves.toBeNull();
  });

  it('refuses a caller whose roster row is not active', async () => {
    const { service } = makeRepository({
      findConversation: vi.fn(async () => minted),
      findParticipants: vi.fn(async () => [{ ...myMembership[0]!, status: 'declined' }]),
    });

    await expect(service.getThreadForTurn(me, 'c-1')).resolves.toBeNull();
  });
});

describe('ChatService.listThreads', () => {
  it('names a direct row after the counterpart and previews the last line', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: '2026-11-01T10:05:00.000Z',
          unreadCount: 2,
          openActions: 0,
          lastMessageBody: 'كيف حالك؟',
          lastMessageSenderKind: 'user' as const,
          lastMessageCreatedAt: '2026-11-01T10:05:00.000Z',
          lastMessageHasAttachments: false,
          counterpartId: peerId,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread).toMatchObject({
      title: 'سارة',
      unreadCount: 2,
      myStatus: 'active',
      lastMessage: { body: 'كيف حالك؟', hasAttachments: false },
    });
    expect(thread?.counterpart?.username).toBe('sara');
  });

  /**
   * The row names the line from the kinds the read projects: the list
   * no longer collapses every file to «مرفق», and a point or a drawing is not
   * an empty preview.
   */
  it('carries the last line’s attachment kinds, point and drawing', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: '2026-11-01T10:05:00.000Z',
          unreadCount: 0,
          openActions: 0,
          lastMessageBody: null,
          lastMessageSenderKind: 'user' as const,
          lastMessageCreatedAt: '2026-11-01T10:05:00.000Z',
          lastMessageHasAttachments: true,
          lastMessageAttachmentMimeTypes: ['image/png', 'video/mp4'],
          lastMessageHasLocation: true,
          lastMessageHasVisual: true,
          counterpartId: peerId,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread?.lastMessage).toMatchObject({
      hasAttachments: true,
      attachmentMimeTypes: ['image/png', 'video/mp4'],
      hasLocation: true,
      hasVisual: true,
    });
  });

  it('carries the caller’s own draft with the list row', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: '2026-11-01T10:05:00.000Z',
          unreadCount: 2,
          openActions: 0,
          lastMessageBody: 'آخر سطر',
          lastMessageSenderKind: 'user' as const,
          lastMessageCreatedAt: '2026-11-01T10:05:00.000Z',
          lastMessageHasAttachments: false,
          myDraftBody: 'سأرسل لاحقاً',
          counterpartId: peerId,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread?.myDraft).toEqual({ body: 'سأرسل لاحقاً', attachmentMimeTypes: [] });
    expect(thread?.lastMessage?.body).toBe('آخر سطر');
  });

  it('names a files-only draft by the kinds it staged', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'c-1',
          kind: 'direct',
          title: null,
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: '2026-11-01T10:05:00.000Z',
          unreadCount: 0,
          openActions: 0,
          lastMessageBody: 'آخر سطر',
          lastMessageSenderKind: 'user' as const,
          lastMessageCreatedAt: '2026-11-01T10:05:00.000Z',
          lastMessageHasAttachments: false,
          myDraftBody: null,
          myDraftAttachmentMimeTypes: ['image/png', 'image/jpeg'],
          counterpartId: peerId,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread?.myDraft).toEqual({
      body: '',
      attachmentMimeTypes: ['image/png', 'image/jpeg'],
    });
  });

  it('draws a group by its title and never as a member’s face', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'g-1',
          kind: 'group',
          title: 'فريق التصميم',
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: null,
          unreadCount: 0,
          openActions: 0,
          lastMessageBody: null,
          lastMessageSenderKind: null,
          lastMessageCreatedAt: null,
          lastMessageHasAttachments: false,
          // The list read orders a member first; a group must not wear them.
          counterpartId: peerId,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread).toMatchObject({ title: 'فريق التصميم', counterpart: null });
  });

  it('projects a specialist row’s mark and scope from the catalogue, without storing either', async () => {
    const { service } = makeRepository(
      {
        listThreads: vi.fn(async () => [
          {
            id: 'a-1',
            kind: 'agent',
            title: 'طبيب أسنان — 2',
            specialistKey: 'dentist',
            turnPhase: { kind: 'thinking' } as const,
            status: 'active',
            createdAt: '2026-11-01T10:00:00.000Z',
            lastMessageAt: null,
            unreadCount: 0,
            openActions: 0,
            lastMessageBody: null,
            lastMessageSenderKind: null,
            lastMessageCreatedAt: null,
            lastMessageHasAttachments: false,
            counterpartId: null,
            myStatus: 'active',
            myRole: 'owner',
            myLastReadAt: null,
          },
        ]),
      },
      {
        specialists: {
          nameFor: () => ({
            nameAr: 'طبيب أسنان',
            retired: false,
            markVariant: 7,
            scope: 'advises',
          }),
        },
      }
    );

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread).toMatchObject({
      // The title keeps the ordinal that tells two dentist threads apart; the
      // projected name is the mark's glyph, not a replacement label.
      title: 'طبيب أسنان — 2',
      specialistKey: 'dentist',
      specialistName: 'طبيب أسنان',
      specialistMarkVariant: 7,
      specialistScope: 'advises',
      turnPhase: { kind: 'thinking' },
    });
  });

  it('names a specialist row by the member’s choice, keeping the ordinal', async () => {
    const { service } = makeRepository(
      {
        listThreads: vi.fn(async () => [
          {
            id: 'a-1',
            kind: 'agent',
            title: 'طبيب أسنان — 2',
            specialistKey: 'dentist',
            turnPhase: null,
            status: 'active',
            createdAt: '2026-11-01T10:00:00.000Z',
            lastMessageAt: null,
            unreadCount: 0,
            openActions: 0,
            lastMessageBody: null,
            lastMessageSenderKind: null,
            lastMessageCreatedAt: null,
            lastMessageHasAttachments: false,
            counterpartId: null,
            myStatus: 'active',
            myRole: 'owner',
            myLastReadAt: null,
          },
        ]),
      },
      {
        specialists: { nameFor: () => ({ nameAr: 'طبيب أسنان', retired: false }) },
        identities: {
          list: async () => ({
            dentist: {
              name: 'د. سارة',
              customName: 'د. سارة',
              avatarVariant: null,
              avatarUrl: null,
              voice: 'feminine',
              tone: 'default',
              note: null,
              updatedAt: '2026-11-27T10:00:00.000Z',
            },
          }),
        },
      }
    );

    const [thread] = (await service.listThreads(me)).threads;
    expect(thread).toMatchObject({
      title: 'د. سارة 2',
      specialistName: 'د. سارة',
      specialistMarkVariant: null,
    });
  });

  it('leaves a row with no catalogue entry on the assistant’s own mark', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [
        {
          id: 'a-2',
          kind: 'agent',
          title: 'مختص قديم',
          specialistKey: 'rolled-back',
          status: 'active',
          createdAt: '2026-11-01T10:00:00.000Z',
          lastMessageAt: null,
          unreadCount: 0,
          openActions: 0,
          lastMessageBody: null,
          lastMessageSenderKind: null,
          lastMessageCreatedAt: null,
          lastMessageHasAttachments: false,
          counterpartId: null,
          myStatus: 'active',
          myRole: 'owner',
          myLastReadAt: null,
        },
      ]),
    });

    const [thread] = (await service.listThreads(me)).threads;

    expect(thread).toMatchObject({
      title: 'مختص قديم',
      specialistKey: 'rolled-back',
      specialistName: null,
      specialistMarkVariant: null,
      specialistScope: null,
    });
  });

  it('drops a declined group invite, which is a dead row the member never joined', async () => {
    const row = (kind: 'direct' | 'group', myStatus: string) => ({
      id: `${kind}-1`,
      kind,
      title: kind === 'group' ? 'فريق' : null,
      status: kind === 'group' ? 'active' : 'declined',
      createdAt: '2026-11-01T10:00:00.000Z',
      lastMessageAt: null,
      unreadCount: 0,
      openActions: 0,
      lastMessageBody: null,
      lastMessageSenderKind: null,
      lastMessageCreatedAt: null,
      lastMessageHasAttachments: false,
      counterpartId: kind === 'direct' ? peerId : null,
      myStatus,
      myRole: 'member',
      myLastReadAt: null,
    });

    const { service } = makeRepository({
      listThreads: vi.fn(async () => [row('group', 'declined'), row('direct', 'declined')]),
    });

    const { threads } = await service.listThreads(me);

    // The direct row stays: its own thread is closed and the surface says so.
    expect(threads.map((thread) => thread.id)).toEqual(['direct-1']);
  });
});

describe('ChatService.listThreads pages', () => {
  const row = (id: string, lastMessageAt: string | null) => ({
    id,
    kind: 'direct' as const,
    title: id,
    status: 'active' as const,
    createdAt: '2026-11-01T10:00:00.000Z',
    lastMessageAt,
    unreadCount: 0,
    openActions: 0,
    lastMessageBody: null,
    lastMessageSenderKind: null,
    lastMessageCreatedAt: null,
    lastMessageHasAttachments: false,
    counterpartId: null,
    myStatus: 'active' as const,
    myRole: 'owner' as const,
    myLastReadAt: null,
  });

  it('returns one bounded page and a cursor only when a lookahead row exists', async () => {
    const listThreads = vi.fn(async () => [
      row('c-1', '2026-11-02T10:00:00.000Z'),
      row('c-2', null),
    ]);
    const { repository, service } = makeRepository({ listThreads });

    const page = await service.listThreads(me, { limit: 1, before: null, beforeId: null });

    expect(page.threads.map((thread) => thread.id)).toEqual(['c-1']);
    expect(page.nextCursor).toBe('2026-11-02T10:00:00.000Z|c-1');
    expect(listThreads).toHaveBeenCalledWith({
      limit: 2,
      before: null,
      beforeId: null,
    });
    expect(repository.chatUnreadTotals).not.toHaveBeenCalled();
  });

  it('has no next cursor when the page is the last one', async () => {
    const { service } = makeRepository({
      listThreads: vi.fn(async () => [row('c-1', null)]),
    });

    const page = await service.listThreads(me, { limit: 1, before: null, beforeId: null });

    expect(page.nextCursor).toBeNull();
  });

  it('passes the caller’s cursor through to the repository', async () => {
    const listThreads = vi.fn(async () => []);
    const { service } = makeRepository({ listThreads });
    const cursor = '2026-11-01T10:00:00.000Z|c-old';

    await service.listThreads(me, { limit: 50, before: cursor.split('|')[0]!, beforeId: 'c-old' });

    expect(listThreads).toHaveBeenCalledWith({
      limit: 51,
      before: '2026-11-01T10:00:00.000Z',
      beforeId: 'c-old',
    });
  });

  it('answers the badge with the aggregate instead of the list', async () => {
    const { repository, service } = makeRepository({
      chatUnreadTotals: vi.fn(async () => ({ messages: 9, conversations: 3 })),
    });

    await expect(service.chatUnreadTotals()).resolves.toEqual({
      messages: 9,
      conversations: 3,
    });
    expect(repository.listThreads).not.toHaveBeenCalled();
  });
});

describe('ChatService.listMessages', () => {
  const participants = [
    {
      conversationId: 'c-1',
      userId: me,
      role: 'owner',
      status: 'active',
      lastReadAt: null,
      invitedBy: null,
      createdAt: '2026-11-01T09:00:00.000Z',
    },
  ];

  const record = (id: string, createdAt: string) => ({
    id,
    conversationId: 'c-1',
    senderId: peerId,
    senderKind: 'user' as const,
    body: id,
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt,
    clientId: null,
  });

  it('answers the newest page with its older cursor on a cold read', async () => {
    const rows = [
      record('m-3', '2026-11-01T10:03:00.000Z'),
      record('m-2', '2026-11-01T10:02:00.000Z'),
    ];
    const findMessages = vi.fn(async () => rows);
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => participants as never),
      findMessages,
    });

    const page = await service.listMessages(me, 'c-1', null);

    expect(findMessages).toHaveBeenCalledWith('c-1', null, 31, null);
    expect(page.messages.map((message) => message.id)).toEqual(['m-2', 'm-3']);
    expect(page.nextCursor).toBeNull();
  });

  /**
   * #2264: a cold open is one request and one membership check. The header is
   * built from the roster the page read already loaded, so `findParticipants`
   * is not asked twice.
   */
  it('carries the header in the page answer, on one membership check', async () => {
    const findParticipants = vi.fn(async () => myMembership);
    const findThreadSummary = vi.fn(async () => ({
      id: 'c-1',
      kind: 'direct',
      title: null,
      status: 'active',
      createdAt: '2026-11-01T10:00:00.000Z',
      lastMessageAt: null,
      unreadCount: 0,
      openActions: 0,
      lastMessageBody: null,
      lastMessageSenderKind: null,
      lastMessageCreatedAt: null,
      lastMessageHasAttachments: false,
      counterpartId: peerId,
      myStatus: 'active',
      myRole: 'owner',
      myLastReadAt: null,
      turnPhase: null,
      archivedAt: null,
    }));
    const { service } = makeRepository({
      findParticipants,
      findThreadSummary,
      findMessages: vi.fn(async () => [record('m-1', '2026-11-01T10:01:00.000Z')]),
    });

    const page = await service.listMessages(me, 'c-1', null, null, true);

    expect(page.thread).toMatchObject({ id: 'c-1', kind: 'direct' });
    expect(page.messages.map((message) => message.id)).toEqual(['m-1']);
    expect(findParticipants).toHaveBeenCalledTimes(1);
    expect(findThreadSummary).toHaveBeenCalledTimes(1);
  });

  it('leaves the header out when the caller did not ask for it', async () => {
    const findThreadSummary = vi.fn(async () => null);
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => myMembership),
      findThreadSummary,
      findMessages: vi.fn(async () => []),
    });

    const page = await service.listMessages(me, 'c-1', null);

    expect(page.thread).toBeUndefined();
    expect(findThreadSummary).not.toHaveBeenCalled();
  });

  it('reads only what is newer for a live delta, with no older cursor (#2262)', async () => {
    const rows = [
      record('m-5', '2026-11-01T10:05:00.000Z'),
      record('m-4', '2026-11-01T10:04:00.000Z'),
    ];
    const findMessages = vi.fn(async () => rows);
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => participants as never),
      findMessages,
    });

    const page = await service.listMessages(me, 'c-1', null, '2026-11-01T10:03:00.000Z');

    // `before` is dropped: a delta is a forward window, not a page step.
    expect(findMessages).toHaveBeenCalledWith('c-1', null, 31, '2026-11-01T10:03:00.000Z');
    expect(page.messages.map((message) => message.id)).toEqual(['m-4', 'm-5']);
    expect(page.nextCursor).toBeNull();
  });

  it('answers a full delta as the newest page, so the client reads the page instead', async () => {
    const rows = Array.from({ length: 31 }, (_, index) =>
      record(`m-new-${index}`, `2026-11-01T11:00:${String(index).padStart(2, '0')}.000Z`)
    );
    const findMessages = vi.fn(async () => rows.reverse());
    const { service } = makeRepository({
      findParticipants: vi.fn(async () => participants as never),
      findMessages,
    });

    const page = await service.listMessages(me, 'c-1', null, '2026-11-01T10:00:00.000Z');

    expect(page.messages).toHaveLength(30);
    expect(page.nextCursor).toBeNull();
  });
});
