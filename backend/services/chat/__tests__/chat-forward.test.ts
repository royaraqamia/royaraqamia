import { describe, expect, it, vi } from 'vitest';

import type {
  ChatRepository,
  ChatMessageRecord,
  InsertForwardedMessageInput,
} from '@/backend/repositories/chat/chat-repository';
import { ChatError, ChatService, type ChatServiceDeps } from '@/backend/services/chat/chat-service';

const ME = 'u-me';
const PEER = 'u-peer';
const SOURCE = 'c-source';
const TARGET = 'c-target';

function sourceMessage(overrides: Partial<ChatMessageRecord> = {}): ChatMessageRecord {
  return {
    id: 'm-1',
    conversationId: SOURCE,
    senderId: PEER,
    senderKind: 'user',
    body: 'hello from the original',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    clientId: null,
    ...overrides,
  };
}

function setup(options: {
  messages?: ChatMessageRecord[];
  attachments?: Array<{
    id: string;
    messageId: string;
    uploaderId: string;
    storagePath: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
  }>;
  media?: ChatMessageRecord['media'];
  insertForwardedMessage?: (input: InsertForwardedMessageInput) => Promise<{
    record: ChatMessageRecord;
    attachmentFailure: null;
  }>;
  existingAgentThread?: string | null;
}) {
  const forwardRows: InsertForwardedMessageInput[] = [];
  const repository = {
    findConversation: vi.fn(async (id: string) => {
      if (id === SOURCE)
        return {
          id: SOURCE,
          kind: 'direct',
          title: null,
          status: 'active',
          createdBy: ME,
          lastMessageAt: null,
          archivedAt: null,
          createdAt: '2026-12-01T09:00:00.000Z',
        };
      if (id === TARGET)
        return {
          id: TARGET,
          kind: 'direct',
          title: null,
          status: 'active',
          createdBy: ME,
          lastMessageAt: null,
          archivedAt: null,
          createdAt: '2026-12-01T09:00:00.000Z',
        };
      return null;
    }),
    findParticipants: vi.fn(async (id: string) => [
      {
        conversationId: id,
        userId: ME,
        role: 'owner',
        status: 'active',
        lastReadAt: null,
        joinedAt: null,
      },
      {
        conversationId: id,
        userId: PEER,
        role: 'member',
        status: 'active',
        lastReadAt: null,
        joinedAt: null,
      },
    ]),
    blockedAmong: vi.fn(async () => []),
    findThreadIdByDirectKey: vi.fn(async () => null),
    resolveActiveDirectPeers: vi.fn(async () => new Map<string, string>()),
    findMessagesByIds: vi.fn(async () => options.messages ?? [sourceMessage()]),
    findAttachments: vi.fn(async () => options.attachments ?? []),
    insertForwardedMessage: vi.fn(async (input: InsertForwardedMessageInput) => {
      forwardRows.push(input);
      if (options.insertForwardedMessage) return options.insertForwardedMessage(input);
      return {
        record: sourceMessage({
          id: `f-${forwardRows.length}`,
          conversationId: input.conversationId,
          senderId: ME,
          senderKind: 'user' as const,
          forwardedFromId: 'm-1',
          forwardedFromKind: 'user' as const,
          forwardedFromUserId: PEER,
          forwardedSpecialistKey: null,
        }),
        attachmentFailure: null,
      };
    }),
    tombstoneMessage: vi.fn(async () => true),
    findActiveAgentThreadId: vi.fn(async () => options.existingAgentThread ?? null),
    createConversation: vi.fn(async () => ({
      id: 'c-agent-new',
      kind: 'agent',
      title: null,
      specialistKey: null,
      status: 'active',
      createdBy: ME,
      lastMessageAt: null,
      archivedAt: null,
      createdAt: '2026-12-01T09:00:00.000Z',
    })),
    addParticipant: vi.fn(async () => undefined),
    countAssistantThreads: vi.fn(async () => 0),
  } as unknown as ChatRepository;

  const deps: ChatServiceDeps = {
    users: {
      getById: vi.fn(async () => null),
      getByUsername: vi.fn(async () => null),
      getMany: vi.fn(async () => []),
      search: vi.fn(async () => []),
    },
    checkRateLimit: vi.fn(async () => true),
    attachments: {
      signedUrl: vi.fn(async () => null),
      download: vi.fn(async () => new Uint8Array([1, 2, 3])),
      upload: vi.fn(async () => true),
      remove: vi.fn(async () => undefined),
    },
    specialists: {
      nameFor: vi.fn((key: string) =>
        key === 'dentist' ? { nameAr: 'طبيب أسنان', retired: false } : null
      ),
    },
  };

  return { service: new ChatService(repository, deps), repository, deps, forwardRows };
}

describe('ChatService.forwardMessages', () => {
  it('writes a live-linked copy of text into an existing conversation', async () => {
    const { service, forwardRows } = setup({});

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'conversation', conversationId: TARGET }],
    });

    expect(results).toEqual([
      { targetId: `conversation:${TARGET}`, success: true, conversationId: TARGET },
    ]);
    expect(forwardRows).toHaveLength(1);
    expect(forwardRows[0]).toMatchObject({
      conversationId: TARGET,
      sourceMessageId: 'm-1',
      attachments: [],
      media: null,
    });
  });

  it('copies attachment bytes into the destination folder before the row is written', async () => {
    const { service, deps, forwardRows } = setup({
      messages: [sourceMessage({ body: null })],
      attachments: [
        {
          id: 'a-1',
          messageId: 'm-1',
          uploaderId: PEER,
          storagePath: `${SOURCE}/old/file.pdf`,
          fileName: 'report.pdf',
          mimeType: 'application/pdf',
          byteSize: 3,
        },
      ],
    });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'conversation', conversationId: TARGET }],
    });

    expect(results[0]).toMatchObject({ success: true });
    expect(deps.attachments.download).toHaveBeenCalledWith(`${SOURCE}/old/file.pdf`);
    const uploadedPath = vi.mocked(deps.attachments.upload).mock.calls[0]?.[0] as string;
    expect(uploadedPath).toMatch(new RegExp(`^${TARGET}/.*/file\\.pdf$`));
    expect(forwardRows[0]?.attachments).toEqual([
      expect.objectContaining({
        storagePath: uploadedPath,
        fileName: 'report.pdf',
        mimeType: 'application/pdf',
        byteSize: 3,
      }),
    ]);
  });

  it('copies generated media with a URL rewritten to the destination conversation', async () => {
    const source = sourceMessage({
      body: null,
      media: [
        {
          kind: 'image',
          url: `/api/chats/media?conversationId=${SOURCE}&path=${encodeURIComponent(`${SOURCE}/generated/a.webp`)}`,
          mimeType: 'image/webp',
          fileName: 'a.webp',
          byteSize: 3,
        },
      ],
    });
    const { service, deps, forwardRows } = setup({ messages: [source] });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'conversation', conversationId: TARGET }],
    });

    expect(results[0]).toMatchObject({ success: true });
    expect(deps.attachments.download).toHaveBeenCalledWith(`${SOURCE}/generated/a.webp`);
    const uploaded = vi.mocked(deps.attachments.upload).mock.calls[0];
    expect(uploaded?.[0]).toMatch(new RegExp(`^${TARGET}/generated/.*\\.webp$`));
    const media = forwardRows[0]?.media;
    expect(media).toHaveLength(1);
    expect(media?.[0]?.url).toContain(`conversationId=${TARGET}`);
    expect(media?.[0]?.url).toContain(encodeURIComponent(uploaded?.[0] as string));
  });

  it('reuses an existing agent thread without creating a new one', async () => {
    const { service, repository, forwardRows } = setup({ existingAgentThread: 'c-agent-old' });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'agent', specialistKey: 'dentist' }],
    });

    expect(results).toEqual([
      { targetId: 'agent:dentist', success: true, conversationId: 'c-agent-old' },
    ]);
    expect(repository.findActiveAgentThreadId).toHaveBeenCalledWith(ME, 'dentist');
    expect(repository.createConversation).not.toHaveBeenCalled();
    expect(forwardRows[0]?.conversationId).toBe('c-agent-old');
  });

  it('opens an agent role on demand and posts the forwarded message there', async () => {
    const { service, repository, forwardRows } = setup({ existingAgentThread: null });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'agent', specialistKey: 'dentist' }],
    });

    expect(results[0]).toEqual({
      targetId: 'agent:dentist',
      success: true,
      conversationId: 'c-agent-new',
    });
    expect(repository.createConversation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'agent', specialistKey: 'dentist', status: 'active' })
    );
    expect(forwardRows[0]?.conversationId).toBe('c-agent-new');
  });

  it('rolls back the target rows and copied objects when a later message fails', async () => {
    const first = sourceMessage({ id: 'm-1' });
    const second = sourceMessage({ id: 'm-2', senderId: ME });
    let calls = 0;
    const { service, repository, deps } = setup({
      messages: [first, second],
      attachments: [
        {
          id: 'a-2',
          messageId: 'm-2',
          uploaderId: ME,
          storagePath: `${SOURCE}/old/file.pdf`,
          fileName: 'file.pdf',
          mimeType: 'application/pdf',
          byteSize: 3,
        },
      ],
      insertForwardedMessage: async (input) => {
        calls += 1;
        if (calls === 2) throw new Error('database refused');
        return {
          record: sourceMessage({
            id: 'f-1',
            conversationId: input.conversationId,
            senderId: ME,
            forwardedFromId: 'm-1',
            forwardedFromKind: 'user',
          }),
          attachmentFailure: null,
        };
      },
    });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1', 'm-2'],
      targets: [{ kind: 'conversation', conversationId: TARGET }],
    });

    expect(results[0]).toMatchObject({ targetId: `conversation:${TARGET}`, success: false });
    expect(repository.tombstoneMessage).toHaveBeenCalledWith('f-1');
    expect(deps.attachments.remove).toHaveBeenCalled();
  });

  it('refuses a missing source message', async () => {
    const { service } = setup({ messages: [] });
    await expect(
      service.forwardMessages(ME, {
        sourceConversationId: SOURCE,
        messageIds: ['m-missing'],
        targets: [{ kind: 'conversation', conversationId: TARGET }],
      })
    ).rejects.toBeInstanceOf(ChatError);
  });

  it('deduplicates two targets that resolve to the same conversation', async () => {
    const { service, forwardRows } = setup({ existingAgentThread: TARGET });

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [
        { kind: 'conversation', conversationId: TARGET },
        { kind: 'agent', specialistKey: 'dentist' },
      ],
    });

    expect(results.every((result) => result.success)).toBe(true);
    expect(forwardRows).toHaveLength(1);
  });

  it('reports a blocked destination as a failed target while another succeeds', async () => {
    const { service, repository } = setup({});
    vi.mocked(repository.blockedAmong).mockImplementation(async (_viewer, ids) =>
      ids.includes(PEER) ? [PEER] : []
    );

    const results = await service.forwardMessages(ME, {
      sourceConversationId: SOURCE,
      messageIds: ['m-1'],
      targets: [{ kind: 'conversation', conversationId: TARGET }],
    });

    expect(results[0]).toMatchObject({ success: false });
  });
});

describe('ChatService.searchForwardMembers', () => {
  function searchPeer(id: string) {
    return {
      id,
      username: `peer-${id}`,
      name: `Peer ${id}`,
      avatar_url: null,
      bio: null,
      verified: true,
      last_seen_at: null,
      gender: null,
    };
  }

  it('pairs each member with the batch map and leaves absent peers null', async () => {
    const { service, repository, deps } = setup({});
    vi.mocked(deps.users.search).mockResolvedValue([searchPeer(PEER), searchPeer('u-pending')]);
    vi.mocked(repository.resolveActiveDirectPeers).mockResolvedValue(new Map([[PEER, TARGET]]));

    const results = await service.searchForwardMembers(ME, 'pe');

    expect(results).toMatchObject([
      { id: PEER, conversationId: TARGET },
      { id: 'u-pending', conversationId: null },
    ]);
    expect(repository.resolveActiveDirectPeers).toHaveBeenCalledWith(ME, [PEER, 'u-pending']);
    expect(repository.blockedAmong).toHaveBeenCalledTimes(1);
    expect(repository.blockedAmong).toHaveBeenCalledWith(ME, [PEER, 'u-pending']);
  });

  it('returns null for a blocked peer even when a direct conversation resolves', async () => {
    const { service, repository, deps } = setup({});
    vi.mocked(deps.users.search).mockResolvedValue([searchPeer(PEER)]);
    vi.mocked(repository.resolveActiveDirectPeers).mockResolvedValue(new Map([[PEER, TARGET]]));
    vi.mocked(repository.blockedAmong).mockResolvedValue([PEER]);

    const [blocked] = await service.searchForwardMembers(ME, 'pe');

    expect(blocked).toMatchObject({ id: PEER, conversationId: null });
  });

  it('bounds a ten-peer search to one users search, one batch resolver and one block filter', async () => {
    const { service, repository, deps } = setup({});
    const peers = Array.from({ length: 10 }, (_, index) => searchPeer(`u-peer-${index}`));
    const conversations = new Map(peers.map((peer, index) => [peer.id, `c-peer-${index}`]));
    vi.mocked(deps.users.search).mockResolvedValue(peers);
    vi.mocked(repository.resolveActiveDirectPeers).mockResolvedValue(conversations);

    const results = await service.searchForwardMembers(ME, 'pe');

    expect(results.map((member) => member.conversationId)).toEqual(
      peers.map((peer) => conversations.get(peer.id))
    );
    const peerIds = peers.map((peer) => peer.id);
    expect(deps.users.search).toHaveBeenCalledTimes(1);
    expect(repository.resolveActiveDirectPeers).toHaveBeenCalledTimes(1);
    expect(repository.resolveActiveDirectPeers).toHaveBeenCalledWith(ME, peerIds);
    expect(repository.blockedAmong).toHaveBeenCalledTimes(1);
    expect(repository.blockedAmong).toHaveBeenCalledWith(ME, peerIds);
    expect(repository.findThreadIdByDirectKey).not.toHaveBeenCalled();
    expect(repository.findConversation).not.toHaveBeenCalled();
    expect(repository.findParticipants).not.toHaveBeenCalled();

    const repositoryCalls =
      vi.mocked(deps.users.search).mock.calls.length +
      vi.mocked(repository.resolveActiveDirectPeers).mock.calls.length +
      vi.mocked(repository.blockedAmong).mock.calls.length +
      vi.mocked(repository.findThreadIdByDirectKey).mock.calls.length +
      vi.mocked(repository.findConversation).mock.calls.length +
      vi.mocked(repository.findParticipants).mock.calls.length;
    expect(repositoryCalls).toBe(3);
  });
});
