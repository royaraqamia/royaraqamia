import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createSupabaseChatRepository } from '@/backend/repositories/chat/supabase-chat-repository';
import { RepositoryError } from '@/backend/shared/repository-error';

interface Result {
  data: unknown;
  error: unknown;
}

/**
 * Minimal PostgREST-shaped fake: it records the builder chain per table so the
 * assertions can name the write that happened, and answers a queue of results
 * per table so one test can script "the insert collides, then the lookup finds
 * the row that collision was made by".
 */
class Builder {
  constructor(
    private readonly table: string,
    private readonly calls: string[],
    private readonly next: () => Result
  ) {}

  private log(op: string): this {
    this.calls.push(`${this.table}:${op}`);
    return this;
  }

  insert(row: unknown) {
    return this.log(`insert ${JSON.stringify(row)}`);
  }
  select(columns?: string) {
    return this.log(columns ? `select ${columns}` : 'select');
  }
  eq(column: string, value: unknown) {
    return this.log(`eq ${column}=${String(value)}`);
  }
  is(column: string, value: unknown) {
    return this.log(`is ${column}=${String(value)}`);
  }
  order(column: string) {
    return this.log(`order ${column}`);
  }
  limit(count: number) {
    this.log(`limit ${count}`);
    return Promise.resolve(this.next());
  }
  lt(column: string, value: unknown) {
    return this.log(`lt ${column}=${String(value)}`);
  }
  gte(column: string, value: unknown) {
    return this.log(`gte ${column}=${String(value)}`);
  }
  single() {
    this.log('single');
    return Promise.resolve(this.next());
  }
  maybeSingle() {
    this.log('maybeSingle');
    return Promise.resolve(this.next());
  }
}

function makeClient(results: Record<string, Result | Result[]> = {}) {
  const calls: string[] = [];
  const cursors: Record<string, number> = {};

  const from = vi.fn((table: string) => {
    const entry = results[table];
    const next = (): Result => {
      if (Array.isArray(entry)) {
        const index = Math.min(cursors[table] ?? 0, entry.length - 1);
        cursors[table] = (cursors[table] ?? 0) + 1;
        return entry[index]!;
      }
      return entry ?? { data: null, error: null };
    };
    return new Builder(table, calls, next);
  });

  return { client: { from } as unknown as SupabaseClient, calls, from };
}

const clientId = '11111111-1111-7111-8111-111111111111';

const messageRow = {
  id: 'm-1',
  conversation_id: 'c-1',
  sender_id: 'u-1',
  sender_kind: 'user',
  body: 'مرحبا',
  reply_to_id: null,
  edited_at: null,
  deleted_at: null,
  created_at: '2026-11-01T10:05:00.000Z',
  client_id: clientId,
};

describe('SupabaseChatRepository.insertMessage — offline write contract (#1033)', () => {
  it("writes the writer's own id for the line and answers it back", async () => {
    const { client, calls } = makeClient({ chat_messages: { data: messageRow, error: null } });
    const repository = createSupabaseChatRepository(client);

    const result = await repository.insertMessage({
      conversationId: 'c-1',
      senderId: 'u-1',
      senderKind: 'user',
      body: 'مرحبا',
      clientId,
    });

    expect(calls[0]).toContain(`"client_id":"${clientId}"`);
    expect(result.record).toMatchObject({ id: 'm-1', clientId, body: 'مرحبا' });
    expect(result.attachmentFailure).toBeNull();
  });

  it('answers the row the first attempt wrote when a replay collides with it', async () => {
    const { client, calls } = makeClient({
      chat_messages: [
        { data: null, error: { code: '23505', message: 'duplicate key value' } },
        { data: messageRow, error: null },
      ],
    });
    const repository = createSupabaseChatRepository(client);

    const result = await repository.insertMessage({
      conversationId: 'c-1',
      senderId: 'u-1',
      senderKind: 'user',
      body: null,
      clientId,
      // The first attempt already wrote these rows: a replay must not add a
      // second copy of the attachment, nor of the message.
      attachments: [
        {
          storagePath: 'c-1/u-1/report.pdf',
          fileName: 'report.pdf',
          mimeType: 'application/pdf',
          byteSize: 2048,
        },
      ],
    });

    expect(result.record).toMatchObject({ id: 'm-1', clientId });
    expect(result.attachmentFailure).toBeNull();
    expect(calls.some((call) => call.startsWith('chat_attachments:insert'))).toBe(false);
    expect(calls).toContain('chat_messages:eq sender_id=u-1');
    expect(calls).toContain(`chat_messages:eq client_id=${clientId}`);
  });

  it('still treats a collision without a client id as an outage', async () => {
    const { client, calls } = makeClient({
      chat_messages: { data: null, error: { code: '23505', message: 'duplicate key value' } },
    });
    const repository = createSupabaseChatRepository(client);

    await expect(
      repository.insertMessage({
        conversationId: 'c-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'مرحبا',
      })
    ).rejects.toBeInstanceOf(RepositoryError);

    // Nothing to reconcile without a client-minted id, so no lookup is made.
    expect(calls.some((call) => call.startsWith('chat_messages:eq'))).toBe(false);
  });
});

describe('SupabaseChatRepository.findMessages', () => {
  it('excludes tombstones so a deleted line vanishes for both parties', async () => {
    const { client, calls } = makeClient({
      chat_messages: { data: [messageRow], error: null },
    });
    const repository = createSupabaseChatRepository(client);

    const rows = await repository.findMessages('c-1', null, 20);

    expect(calls).toContain('chat_messages:eq conversation_id=c-1');
    expect(calls).toContain('chat_messages:is deleted_at=null');
    expect(calls).toContain('chat_messages:limit 20');
    expect(rows).toHaveLength(1);
  });

  it('floors a live delta at the newest line the client holds (#2262)', async () => {
    const { client, calls } = makeClient({
      chat_messages: { data: [messageRow], error: null },
    });
    const repository = createSupabaseChatRepository(client);

    await repository.findMessages('c-1', null, 31, '2026-11-01T10:05:00.000Z');

    expect(calls).toContain('chat_messages:gte created_at=2026-11-01T10:05:00.000Z');
    // The window is forward, never a page step backwards.
    expect(calls.some((call) => call.startsWith('chat_messages:lt'))).toBe(false);
  });

  it('reads only the columns a row draws, never the SVG (#2324)', async () => {
    const media = {
      kind: 'image',
      url: '/api/chats/media?conversationId=c-1&path=c-1%2Fm-1%2Fp.png',
      mimeType: 'image/png',
    };
    const sources = [
      {
        url: 'https://example.com/a',
        title: 'مثال',
        domain: 'example.com',
        publishedDate: null,
      },
    ];
    const { client, calls } = makeClient({
      chat_messages: {
        data: [
          {
            ...messageRow,
            has_visual: true,
            visual_width: 320,
            visual_height: 180,
            media,
            sources,
          },
        ],
        error: null,
      },
    });
    const repository = createSupabaseChatRepository(client);

    const rows = await repository.findMessages('c-1', null, 20);

    const select = calls.find((call) => call.startsWith('chat_messages:select'));
    expect(select).not.toContain('visual_svg');
    expect(select).toContain('has_visual');
    // The three fields a row still draws ride the same read, unchanged.
    expect(rows[0]).toMatchObject({
      hasVisual: true,
      visualWidth: 320,
      visualHeight: 180,
      visual: null,
      media: [media],
      sources,
    });
  });

  it('reads a row with no drawing as a row with nothing to fetch (#2324)', async () => {
    const { client } = makeClient({ chat_messages: { data: [messageRow], error: null } });
    const repository = createSupabaseChatRepository(client);

    const [row] = await repository.findMessages('c-1', null, 20);

    expect(row).toMatchObject({
      hasVisual: false,
      visualWidth: null,
      visualHeight: null,
      visual: null,
    });
  });

  it('still answers a drawing it was handed, such as a replay row (#2324)', async () => {
    const spec = { svg: '<svg viewBox="0 0 10 10"></svg>' };
    const { client } = makeClient({
      chat_messages: { data: { ...messageRow, visual_svg: spec }, error: null },
    });
    const repository = createSupabaseChatRepository(client);

    const result = await repository.insertMessage({
      conversationId: 'c-1',
      senderId: 'u-1',
      senderKind: 'user',
      body: 'مرحبا',
      visual: spec,
    });

    expect(result.record).toMatchObject({ hasVisual: true, visual: spec });
  });
});

describe('SupabaseChatRepository.findMessageVisual (#2324)', () => {
  it('reads one stored drawing by message id, for the row that draws it', async () => {
    const spec = { svg: '<svg viewBox="0 0 10 10"></svg>' };
    const { client, calls } = makeClient({
      chat_messages: { data: { visual_svg: spec }, error: null },
    });
    const repository = createSupabaseChatRepository(client);

    await expect(repository.findMessageVisual('m-1')).resolves.toEqual(spec);
    expect(calls).toContain('chat_messages:select visual_svg');
    expect(calls).toContain('chat_messages:eq id=m-1');
  });

  it('answers null for a row with no drawing, or one RLS does not show', async () => {
    const { client } = makeClient({
      chat_messages: { data: null, error: null },
    });
    const repository = createSupabaseChatRepository(client);

    await expect(repository.findMessageVisual('m-1')).resolves.toBeNull();
  });
});

describe('SupabaseChatRepository.resolveActiveDirectPeers (#2740)', () => {
  it('maps the batch RPC answer and drops the viewer and duplicate ids', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ peer_id: 'u-a', conversation_id: 'c-a' }],
      error: null,
    }));
    const repository = createSupabaseChatRepository({
      rpc,
    } as unknown as SupabaseClient<Database>);

    const result = await repository.resolveActiveDirectPeers('u-me', ['u-a', 'u-a', 'u-me']);

    expect(rpc).toHaveBeenCalledWith('resolve_active_direct_peers', {
      p_viewer_id: 'u-me',
      p_peer_ids: ['u-a'],
    });
    expect(result).toEqual(new Map([['u-a', 'c-a']]));
  });

  it('answers an empty map without calling the RPC when there is no candidate', async () => {
    const rpc = vi.fn();
    const repository = createSupabaseChatRepository({
      rpc,
    } as unknown as SupabaseClient<Database>);

    await expect(repository.resolveActiveDirectPeers('u-me', ['u-me'])).resolves.toEqual(new Map());
    expect(rpc).not.toHaveBeenCalled();
  });
});
