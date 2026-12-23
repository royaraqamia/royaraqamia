import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createIndexedDbAdapter } from '@/frontend/shared/local-store/indexeddb-adapter';
import { acquireLocalStore, closeAllLocalStores } from '@/frontend/shared/local-store/connection';
import {
  GUEST_IDENTITY,
  localStoreName,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import { createMemoryLocalStoreAdapter } from '@/frontend/shared/local-store/memory-adapter';
import type { LocalStoreAdapter } from '@/frontend/shared/local-store/adapter';
import type { OutboxEntry } from '@/frontend/shared/local-store/outbox';
import {
  clearNativeLocalStoreIdentity,
  hasNativeLocalStoreBridge,
  openShellNativeLocalStoreAdapter,
  shellLocalStoreBridge,
} from '@/frontend/shared/local-store/native-adapter';
import { NotesLocalStore, notesStoreMigrations } from '@/frontend/api/notes/local-store';
import { DraftsLocalStore, draftsStoreMigrations } from '@/frontend/api/drafts/local-store';
import { LeadsLocalStore, leadsStoreMigrations } from '@/frontend/api/leads/local-store';
import {
  SpendtrackLocalStore,
  spendtrackStoreMigrations,
} from '@/frontend/api/spendtrack/local-store';
import { LinksnapLocalStore, linksnapStoreMigrations } from '@/frontend/api/linksnap/local-store';
import {
  FlashcardsLocalStore,
  flashcardsStoreMigrations,
} from '@/frontend/api/flashcards/local-store';
import { HabitLocalStore, habitStoreMigrations } from '@/frontend/api/habitflow/local-store';
import { QuranLocalStore, quranStoreMigrations } from '@/frontend/api/quran/local-store';
import {
  BlogpressLocalStore,
  blogpressStoreMigrations,
} from '@/frontend/api/blogpress/local-store';
import { ChatsLocalStore, chatsStoreMigrations } from '@/frontend/api/chats/local-store';
import { COMPOSER_DRAFT_RETENTION_MS } from '@/shared/text/draft-retention';

const BUNDLED_ORIGIN = 'https://localhost';

interface Call {
  method: string;
  payload: Record<string, unknown>;
}

/**
 * Stands in for the Android `RoyShellLocalStore` interface: same callback
 * shape, with each partition backed by the shared in-memory adapter so the
 * TypeScript callback transport and validation are exercised end to end.
 */
class FakeShellLocalStoreBridge {
  calls: Call[] = [];
  partitions = new Map<string, LocalStoreAdapter>();
  refuseCommit = false;

  private respond(id: string, result: unknown) {
    const callback = (
      globalThis as { __royaLocalStoreCallback?: (id: string, raw: string) => void }
    ).__royaLocalStoreCallback;
    callback?.(id, JSON.stringify(result));
  }

  call = (id: string, method: string, raw: string) => {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    this.calls.push({ method, payload });
    const name = typeof payload.name === 'string' ? payload.name : '';
    const adapter = name ? this.partitions.get(name) : undefined;
    if (method === 'open') {
      if (!this.partitions.has(name)) {
        const stores =
          typeof payload.stores === 'object' && payload.stores !== null
            ? (payload.stores as Record<string, string>)
            : {};
        this.partitions.set(name, createMemoryLocalStoreAdapter({ name, stores }));
      }
      this.respond(id, { ok: true });
      return;
    }
    if (method === 'clearIdentity') {
      const identity = String(payload.identity);
      let cleared = 0;
      for (const partition of [...this.partitions.keys()]) {
        if (partition.endsWith(`__${identity}`)) {
          this.partitions.delete(partition);
          cleared += 1;
        }
      }
      this.respond(id, { ok: true, cleared });
      return;
    }
    if (method === 'clearAll') {
      this.partitions.clear();
      this.respond(id, { ok: true });
      return;
    }
    if (!adapter) {
      this.respond(id, { ok: false, reason: 'unknown' });
      return;
    }
    void (async () => {
      switch (method) {
        case 'close':
          this.respond(id, { ok: true });
          return;
        case 'readAll':
          this.respond(id, { ok: true, rows: await adapter.readAll(String(payload.store)) });
          return;
        case 'getOne':
          this.respond(id, {
            ok: true,
            row: await adapter.getOne(String(payload.store), payload.key as string),
          });
          return;
        case 'commitChanges':
          if (this.refuseCommit) {
            this.respond(id, { ok: true, committed: false });
            return;
          }
          this.respond(id, {
            ok: true,
            committed: await adapter.commitChanges(
              payload.changes as never,
              payload.intent as never,
              { replaceOutboxTypes: payload.replaceOutboxTypes as never }
            ),
          });
          return;
        case 'delete':
          this.respond(id, {
            ok: true,
            deleted: await adapter.delete(String(payload.store), payload.keys as readonly string[]),
          });
          return;
        case 'clear':
          this.respond(id, {
            ok: true,
            cleared: await adapter.clear(payload.stores as readonly string[]),
          });
          return;
        case 'getOutbox':
          this.respond(id, {
            ok: true,
            entries: await adapter.getOutbox(payload.page as never),
          });
          return;
        case 'getOutboxEntry':
          this.respond(id, {
            ok: true,
            entry: await adapter.getOutboxEntry(Number(payload.seq)),
          });
          return;
        case 'putOutboxEntries':
          this.respond(id, {
            ok: true,
            stored: await adapter.putOutboxEntries(payload.entries as readonly OutboxEntry[]),
          });
          return;
        case 'deleteOutboxEntries':
          this.respond(id, {
            ok: true,
            removed: await adapter.deleteOutboxEntries(payload.seqs as readonly number[]),
          });
          return;
        default:
          this.respond(id, { ok: false, reason: 'unknown_method' });
      }
    })();
  };
}

function bundled() {
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
}

function web() {
  vi.stubGlobal('location', { origin: 'https://royaraqamia.com' });
}

function installBridge(bridge: FakeShellLocalStoreBridge) {
  vi.stubGlobal('RoyShellLocalStore', bridge);
}

async function seedNotesIndexedDb(identity = GUEST_IDENTITY): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('notes', identity);
  const lease = await acquireLocalStore(name, notesStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'notes',
      put: {
        clientId: 'note-1',
        id: 'note-1',
        body: 'قديمة',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'note',
      type: 'note.create',
      payload: { clientId: 'note-1', body: 'قديمة' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedDraftsIndexedDb(identity = GUEST_IDENTITY): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('drafts', identity);
  const lease = await acquireLocalStore(name, draftsStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'drafts',
      put: { key: 'chat:c1', scope: 'chat', body: 'مسودة', updatedAt: 1000 },
    },
    {
      store: 'drafts',
      put: { key: 'post:new', scope: 'post', body: 'منشور', updatedAt: 2000 },
    },
  ]);
  lease.close();
  return factory;
}

async function seedLeadsIndexedDb(identity = GUEST_IDENTITY): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('leads', identity);
  const lease = await acquireLocalStore(name, leadsStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'lead-intent-1',
      entity: 'lead',
      type: 'training.submit',
      payload: { a: 1 },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedSpendtrackIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('spendtrack', identity);
  const lease = await acquireLocalStore(name, spendtrackStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'categories',
      put: {
        id: 'c1',
        clientId: 'c1',
        user_id: 'u1',
        name: 'طعام',
        colorHex: '#10b981',
        created_at: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'category',
      type: 'category.create',
      payload: { clientId: 'c1', name: 'طعام' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedLinksnapIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('linksnap', identity);
  const lease = await acquireLocalStore(name, linksnapStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'links',
      put: {
        clientId: 'l1',
        code: 'abc123',
        originalUrl: 'https://example.com',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        expiresAt: null,
        isBlocked: false,
        passwordProtected: false,
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'link',
      type: 'link.create',
      payload: { clientId: 'l1', code: 'abc123', originalUrl: 'https://example.com' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedFlashcardsIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('flashcards', identity);
  const lease = await acquireLocalStore(name, flashcardsStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'decks',
      put: {
        id: 'd1',
        clientId: 'd1',
        title: 'عربي',
        description: '',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
    },
    {
      store: 'cards',
      put: {
        id: 'c1',
        clientId: 'c1',
        deckId: 'd1',
        kind: 'basic',
        front: 'سؤال',
        back: 'جواب',
        state: 'new',
        dueAt: null,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'deck',
      type: 'deck.create',
      payload: { clientId: 'd1', title: 'عربي' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedHabitflowIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('habitflow', identity);
  const lease = await acquireLocalStore(name, habitStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'habits',
      put: {
        id: 'h1',
        clientId: 'h1',
        name: 'قراءة',
        frequency: 'daily',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        archived: false,
        target: null,
        targetPeriod: null,
        reminderTime: null,
        deletedAt: null,
      },
    },
    {
      store: 'logs',
      put: {
        id: 'log1',
        clientId: 'log1',
        habitId: 'h1',
        date: '2026-10-01',
        completed: true,
        completedAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-01T10:00:00.000Z',
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'habit',
      type: 'habit.create',
      payload: { clientId: 'h1', name: 'قراءة' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedQuranIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('quran', identity);
  const lease = await acquireLocalStore(name, quranStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'readingPosition',
      put: {
        key: 'current',
        surah: 1,
        ayah: 1,
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    },
    {
      store: 'bookmarks',
      put: {
        clientId: 'b1',
        surah: 1,
        ayah: 1,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'bookmark',
      type: 'bookmark.set',
      payload: { surah: 1, ayah: 1, deletedAt: null },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function seedBlogpressIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('blogpress', identity);
  const lease = await acquireLocalStore(name, blogpressStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'drafts',
      put: {
        id: 'p1',
        clientId: 'p1',
        slug: 'first',
        content: 'قديم',
        status: 'draft',
        coverImage: '',
        metaTitle: '',
        metaDesc: '',
        publishAt: null,
        publishedAt: null,
        viewCount: 0,
        featured: false,
        communityVisible: true,
        readingTimeMinutes: 0,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        isNew: true,
        deletedAt: null,
      },
    },
    {
      store: 'media',
      put: {
        id: 'm1',
        postId: 'p1',
        fileName: 'a.png',
        mimeType: 'image/png',
        blob: new NodeBlob(['hello image'], { type: 'image/png' }) as unknown as Blob,
        status: 'pending',
        url: null,
      },
    },
    { store: 'meta', put: { key: 'syncCursor', value: 'cursor-1' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'post',
      type: 'post.save',
      payload: { id: 'p1', slug: 'first' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

async function readBlobText(blob: Blob): Promise<string> {
  const buffer =
    typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error('blob read failed'));
          reader.readAsArrayBuffer(blob);
        });
  return new TextDecoder().decode(buffer);
}

async function seedChatsIndexedDb(identity = userIdentity('u1')): Promise<IDBFactory> {
  const factory = new IDBFactory();
  const name = localStoreName('chats', identity);
  const lease = await acquireLocalStore(name, chatsStoreMigrations, factory);
  const source = createIndexedDbAdapter(lease, name);
  await source.commitChanges([
    {
      store: 'threads',
      put: {
        id: 'c-1',
        kind: 'direct',
        status: 'active',
        title: 'دردشة',
        lastMessageAt: '2026-10-01T00:00:00.000Z',
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    },
    {
      store: 'headers',
      put: {
        id: 'c-1',
        kind: 'direct',
        status: 'active',
        title: 'دردشة',
        participants: [],
        lastMessageAt: '2026-10-01T00:00:00.000Z',
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    },
    {
      store: 'messages',
      put: {
        id: 'm-1',
        conversationId: 'c-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'الأولى',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-10-01T00:00:00.000Z',
        attachments: [],
        replyTo: null,
      },
    },
    {
      store: 'messages',
      put: {
        id: 'm-2',
        conversationId: 'c-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'الثانية',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-10-01T00:01:00.000Z',
        attachments: [],
        replyTo: null,
      },
    },
    {
      store: 'media',
      put: {
        key: 'k1',
        clientId: null,
        conversationId: 'c-1',
        fileName: 'a.txt',
        mimeType: 'text/plain',
        bytes: 5,
        blob: new NodeBlob(['hello'], { type: 'text/plain' }) as unknown as Blob,
        kind: 'attachment',
        storedAt: 1,
        lastUsedAt: 1,
      },
    },
    { store: 'meta', put: { key: 'note', value: 'kept' } },
  ]);
  await source.putOutboxEntries([
    {
      seq: 1,
      id: 'intent-1',
      entity: 'chat_message',
      type: 'message.send',
      payload: { conversationId: 'c-1', body: 'مرحبا', clientId: 'client-1' },
      createdAt: 1,
      attempts: 0,
      status: 'pending',
      lastError: null,
      nextAttemptAt: 0,
    } as OutboxEntry,
  ]);
  lease.close();
  return factory;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'RoyShellLocalStore');
  Reflect.deleteProperty(globalThis, '__royaLocalStoreCallback');
  vi.unstubAllGlobals();
});

describe('the bundled shell native Local Store bridge', () => {
  it('is unavailable on the web and without the shell interface', async () => {
    web();
    expect(hasNativeLocalStoreBridge()).toBe(false);
    expect(await openShellNativeLocalStoreAdapter({ name: 'notes__guest' })).toBeNull();

    bundled();
    expect(hasNativeLocalStoreBridge()).toBe(false);
    installBridge(new FakeShellLocalStoreBridge());
    expect(shellLocalStoreBridge()).toBeDefined();
    expect(hasNativeLocalStoreBridge()).toBe(true);
  });

  it('migrates Notes from IndexedDB once, then serves the native store', async () => {
    const factory = await seedNotesIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await NotesLocalStore.open(GUEST_IDENTITY, factory);
    expect((await store.getNotes()).map((note) => note.body)).toEqual(['قديمة']);
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);
    expect(await store.getSyncCursor()).toBe('cursor-1');

    // The native partition holds the rows and the source IndexedDB was cleared.
    const native = bridge.partitions.get(localStoreName('notes', GUEST_IDENTITY))!;
    expect(await native.readAll('notes')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('notes', GUEST_IDENTITY),
      notesStoreMigrations,
      factory
    );
    expect(await createIndexedDbAdapter(sourceLease, sourceLease.name).readAll('notes')).toEqual(
      []
    );
    expect(
      await createIndexedDbAdapter(sourceLease, sourceLease.name).getOne('meta', 'syncCursor')
    ).toBeNull();
    expect(await createIndexedDbAdapter(sourceLease, sourceLease.name).getOutbox()).toEqual([]);
    sourceLease.close();

    await store.updateNote('note-1', { body: 'جديدة' });
    expect((await store.getNotes()).map((note) => note.body)).toEqual(['جديدة']);
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'note.create',
      'note.update',
    ]);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps the IndexedDB path when a native migration fails', async () => {
    const factory = await seedNotesIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await NotesLocalStore.open(GUEST_IDENTITY, factory);
    expect((await store.getNotes()).map((note) => note.body)).toEqual(['قديمة']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('clears a leaving identity partition through the bridge', async () => {
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);
    const identity = userIdentity('u1');
    const adapter = await openShellNativeLocalStoreAdapter({
      name: localStoreName('notes', identity),
      stores: { notes: 'clientId' },
    });
    await adapter?.commitChanges([{ store: 'notes', put: { clientId: 'n1', body: 'x' } }]);
    adapter?.close();

    expect(await clearNativeLocalStoreIdentity(identity)).toBe(true);
    expect(bridge.partitions.has(localStoreName('notes', identity))).toBe(false);
    expect(bridge.calls.some((call) => call.method === 'clearIdentity')).toBe(true);
  });

  it('migrates Drafts from IndexedDB to the native store and prunes there', async () => {
    const factory = await seedDraftsIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await DraftsLocalStore.open(GUEST_IDENTITY, factory);
    expect(await store.getDraft('chat:c1')).toMatchObject({ body: 'مسودة', scope: 'chat' });
    expect(await store.getDraft('post:new')).toMatchObject({ body: 'منشور', scope: 'post' });

    const native = bridge.partitions.get(localStoreName('drafts', GUEST_IDENTITY))!;
    expect(await native.readAll('drafts')).toHaveLength(2);
    const sourceLease = await acquireLocalStore(
      localStoreName('drafts', GUEST_IDENTITY),
      draftsStoreMigrations,
      factory
    );
    expect(await createIndexedDbAdapter(sourceLease, sourceLease.name).readAll('drafts')).toEqual(
      []
    );
    sourceLease.close();

    await store.saveDraft('note:new', 'ملاحظة جديدة', 3000);
    expect(await store.getDraft('note:new')).toMatchObject({ body: 'ملاحظة جديدة' });
    expect(await store.prune(3000 + COMPOSER_DRAFT_RETENTION_MS + 1)).toBe(3);
    expect((await native.readAll('drafts')).length).toBe(0);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps Drafts on IndexedDB when native migration fails', async () => {
    const factory = await seedDraftsIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await DraftsLocalStore.open(GUEST_IDENTITY, factory);
    expect(await store.getDraft('chat:c1')).toMatchObject({ body: 'مسودة' });
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates Leads from IndexedDB Outbox to the native store and keeps replay order', async () => {
    const factory = await seedLeadsIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await LeadsLocalStore.open(GUEST_IDENTITY, factory);
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['lead-intent-1']);

    const native = bridge.partitions.get(localStoreName('leads', GUEST_IDENTITY))!;
    expect(await native.getOutbox()).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('leads', GUEST_IDENTITY),
      leadsStoreMigrations,
      factory
    );
    expect(await createIndexedDbAdapter(sourceLease, sourceLease.name).getOutbox()).toEqual([]);
    sourceLease.close();

    await store.enqueue({ entity: 'lead', type: 'retainer.submit', payload: { b: 2 } });
    const entries = await store.getOutbox();
    expect(entries.map((entry) => entry.type)).toEqual(['training.submit', 'retainer.submit']);
    expect(entries[1]?.seq).toBe(2);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps Leads on IndexedDB when native migration fails', async () => {
    const factory = await seedLeadsIndexedDb();
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await LeadsLocalStore.open(GUEST_IDENTITY, factory);
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['lead-intent-1']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates SpendTrack records, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedSpendtrackIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await SpendtrackLocalStore.open(identity, factory);
    expect((await store.getCategories()).map((category) => category.name)).toEqual(['طعام']);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('spendtrack', identity))!;
    expect(await native.readAll('categories')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('spendtrack', identity),
      spendtrackStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('categories')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    await store.createCategory({ name: 'مواصلات', colorHex: '#111111' });
    expect((await store.getCategories()).map((category) => category.name)).toEqual([
      'طعام',
      'مواصلات',
    ]);
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'category.create',
      'category.create',
    ]);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps SpendTrack on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedSpendtrackIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await SpendtrackLocalStore.open(identity, factory);
    expect((await store.getCategories()).map((category) => category.name)).toEqual(['طعام']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates LinkSnap records, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedLinksnapIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await LinksnapLocalStore.open(identity, factory);
    expect((await store.getLinks()).map((link) => link.code)).toEqual(['abc123']);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('linksnap', identity))!;
    expect(await native.readAll('links')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('linksnap', identity),
      linksnapStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('links')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    const created = await store.createLink({ originalUrl: 'https://second.example' });
    expect((await store.getLinks()).map((link) => link.clientId)).toContain(created.clientId);
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'link.create',
      'link.create',
    ]);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps LinkSnap on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedLinksnapIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await LinksnapLocalStore.open(identity, factory);
    expect((await store.getLinks()).map((link) => link.code)).toEqual(['abc123']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates Flashcards decks, cards, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedFlashcardsIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await FlashcardsLocalStore.open(identity, factory);
    expect((await store.getDecks()).map((deck) => deck.title)).toEqual(['عربي']);
    expect((await store.getCards('d1')).map((card) => card.front)).toEqual(['سؤال']);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('flashcards', identity))!;
    expect(await native.readAll('decks')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('flashcards', identity),
      flashcardsStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('decks')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    await store.createDeck({ title: 'ثاني' });
    expect((await store.getDecks()).map((deck) => deck.title)).toEqual(['ثاني', 'عربي']);
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'deck.create',
      'deck.create',
    ]);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps Flashcards on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedFlashcardsIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await FlashcardsLocalStore.open(identity, factory);
    expect((await store.getDecks()).map((deck) => deck.title)).toEqual(['عربي']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates HabitFlow habits, logs, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedHabitflowIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await HabitLocalStore.open(identity, factory);
    expect((await store.getHabits()).map((habit) => habit.name)).toEqual(['قراءة']);
    expect((await store.getLogs('2026-10-01', '2026-10-31')).map((log) => log.id)).toEqual([
      'log1',
    ]);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('habitflow', identity))!;
    expect(await native.readAll('habits')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('habitflow', identity),
      habitStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('habits')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    await store.toggleLog('h1', '2026-10-02', true);
    expect(await store.getLogs('2026-10-01', '2026-10-31')).toHaveLength(2);

    await store.restoreFromBackup({
      habits: [
        {
          id: 'h2',
          name: 'مشي',
          frequency: 'daily',
          createdAt: '2026-10-03T00:00:00.000Z',
          archived: false,
        },
      ],
      logs: [],
    });
    expect((await store.getHabits()).map((habit) => habit.id)).toEqual(['h2']);
    expect((await store.getLogs('2026-10-01', '2026-10-31')).length).toBe(0);
    expect((await store.getOutbox()).map((entry) => entry.type).at(-1)).toBe('backup.restore');
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps HabitFlow on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedHabitflowIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await HabitLocalStore.open(identity, factory);
    expect((await store.getHabits()).map((habit) => habit.name)).toEqual(['قراءة']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('migrates Quran position, bookmarks, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedQuranIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await QuranLocalStore.open(identity, factory);
    expect(await store.getReadingPosition()).toMatchObject({ surah: 1, ayah: 1 });
    expect((await store.listBookmarks()).map((bookmark) => bookmark.clientId)).toEqual(['b1']);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('quran', identity))!;
    expect(await native.readAll('bookmarks')).toHaveLength(1);
    const sourceLease = await acquireLocalStore(
      localStoreName('quran', identity),
      quranStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('bookmarks')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    await store.saveReadingPosition(2, 5);
    await store.saveReadingPosition(3, 7);
    expect(await store.getReadingPosition()).toMatchObject({ surah: 3, ayah: 7 });
    const positionIntents = (await store.getOutbox()).filter(
      (entry) => entry.type === 'position.set'
    );
    expect(positionIntents).toHaveLength(1);
    expect(positionIntents[0]?.payload).toMatchObject({ surah: 3, ayah: 7 });

    await store.toggleBookmark(1, 2);
    expect((await store.listBookmarks()).map((bookmark) => bookmark.ayah)).toEqual([1, 2]);
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'bookmark.set',
      'position.set',
      'bookmark.set',
    ]);
    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps Quran on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedQuranIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await QuranLocalStore.open(identity, factory);
    expect((await store.listBookmarks()).map((bookmark) => bookmark.clientId)).toEqual(['b1']);
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });
  it('migrates BlogPress drafts, media blobs, cursor and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedBlogpressIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await BlogpressLocalStore.open(identity, factory);
    expect((await store.getDrafts()).map((draft) => draft.slug)).toEqual(['first']);
    expect(await store.getSyncCursor()).toBe('cursor-1');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);
    const media = await store.getMedia('m1');
    expect(media?.blob).toBeInstanceOf(Blob);
    expect(media?.blob.type).toBe('image/png');
    expect(await readBlobText(media!.blob)).toBe('hello image');

    const native = bridge.partitions.get(localStoreName('blogpress', identity))!;
    expect(await native.readAll('drafts')).toHaveLength(1);
    const encoded = (await native.readAll('media')) as Array<{ blob: unknown }>;
    expect(encoded).toHaveLength(1);
    expect(encoded[0]?.blob).toMatchObject({ __royaLocalStoreBlob: 1, type: 'image/png' });

    const sourceLease = await acquireLocalStore(
      localStoreName('blogpress', identity),
      blogpressStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('drafts')).toEqual([]);
    expect(await source.readAll('media')).toEqual([]);
    expect(await source.getOne('meta', 'syncCursor')).toBeNull();
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    await store.saveDraft({
      id: 'p1',
      slug: 'updated',
      content: 'جديد',
      coverImage: '',
      metaTitle: '',
      metaDesc: '',
    });
    expect((await store.getDraft('p1'))?.slug).toBe('updated');

    const added = await store.putMedia({
      postId: 'p1',
      fileName: 'new.txt',
      mimeType: 'text/plain',
      blob: new Blob(['محتوى'], { type: 'text/plain' }),
    });
    const roundtrip = await store.getMedia(added.id);
    expect(roundtrip?.blob).toBeInstanceOf(Blob);
    expect(roundtrip?.blob.type).toBe('text/plain');
    expect(await readBlobText(roundtrip!.blob)).toBe('محتوى');
    expect((await store.getPendingMedia()).map((row) => row.id)).toContain(added.id);

    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps BlogPress on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedBlogpressIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await BlogpressLocalStore.open(identity, factory);
    expect((await store.getDrafts()).map((draft) => draft.slug)).toEqual(['first']);
    const media = await store.getMedia('m1');
    expect(media?.blob.type).toBe('image/png');
    expect(await readBlobText(media!.blob)).toBe('hello image');
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });
  it('migrates Chats threads, headers, messages, media, meta and Outbox to the native store', async () => {
    const identity = userIdentity('u1');
    const factory = await seedChatsIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bundled();
    installBridge(bridge);

    const store = await ChatsLocalStore.open(identity, factory);
    expect((await store.getThreads()).map((row) => row.id)).toEqual(['c-1']);
    expect((await store.getThread('c-1'))?.title).toBe('دردشة');
    expect((await store.getMessages('c-1')).map((row) => row.id)).toEqual(['m-1', 'm-2']);
    const media = await store.getMedia('k1');
    expect(media?.type).toBe('text/plain');
    expect(await readBlobText(media!)).toBe('hello');
    expect((await store.getOutbox()).map((entry) => entry.id)).toEqual(['intent-1']);

    const native = bridge.partitions.get(localStoreName('chats', identity))!;
    expect(await native.readAll('headers')).toHaveLength(1);
    expect(await native.getOne('meta', 'note')).toEqual({ key: 'note', value: 'kept' });
    const encoded = (await native.readAll('media')) as Array<{ blob: unknown }>;
    expect(encoded).toHaveLength(1);
    expect(encoded[0]?.blob).toMatchObject({ __royaLocalStoreBlob: 1, type: 'text/plain' });

    const sourceLease = await acquireLocalStore(
      localStoreName('chats', identity),
      chatsStoreMigrations,
      factory
    );
    const source = createIndexedDbAdapter(sourceLease, sourceLease.name);
    expect(await source.readAll('threads')).toEqual([]);
    expect(await source.readAll('headers')).toEqual([]);
    expect(await source.readAll('messages')).toEqual([]);
    expect(await source.readAll('media')).toEqual([]);
    expect(await source.getOutbox()).toEqual([]);
    sourceLease.close();

    const header = (await store.getThread('c-1'))!;
    await store.saveThread({ ...header, title: 'محدث' });
    expect((await store.getThread('c-1'))?.title).toBe('محدث');
    await store.patchMessage('m-1', { body: 'معدلة' });
    expect((await store.getMessages('c-1'))[0]?.body).toBe('معدلة');

    const beforeMediaOps = bridge.calls.length;
    await store.saveMedia({
      key: 'k2',
      clientId: null,
      conversationId: 'c-1',
      fileName: 'b.txt',
      mimeType: 'text/plain',
      bytes: 3,
      blob: new Blob(['abc'], { type: 'text/plain' }),
      kind: 'attachment',
      storedAt: 1,
      lastUsedAt: 1,
    });
    const added = await store.getMedia('k2');
    expect(added?.type).toBe('text/plain');
    expect(await readBlobText(added!)).toBe('abc');

    await store.getMedia('k1', 999);
    const metaRows = (await native.readAll('meta')) as Array<{
      key: string;
      mediaKey?: string;
      bytes?: number;
      lastUsedAt?: number;
      blob?: unknown;
    }>;
    expect(metaRows.find((row) => row.mediaKey === 'k1')).toMatchObject({ lastUsedAt: 999 });
    const addedMeta = metaRows.find((row) => row.mediaKey === 'k2');
    expect(addedMeta).toMatchObject({ bytes: 3 });
    expect(addedMeta).not.toHaveProperty('blob');
    expect(
      bridge.calls
        .slice(beforeMediaOps)
        .some((call) => call.method === 'readAll' && call.payload.store === 'media')
    ).toBe(false);

    store.close();
    await closeAllLocalStores(factory);
  });

  it('keeps Chats on IndexedDB when native migration fails', async () => {
    const identity = userIdentity('u1');
    const factory = await seedChatsIndexedDb(identity);
    const bridge = new FakeShellLocalStoreBridge();
    bridge.refuseCommit = true;
    bundled();
    installBridge(bridge);

    const store = await ChatsLocalStore.open(identity, factory);
    expect((await store.getThreads()).map((row) => row.id)).toEqual(['c-1']);
    expect((await store.getMessages('c-1')).map((row) => row.id)).toEqual(['m-1', 'm-2']);
    const media = await store.getMedia('k1');
    expect(media?.type).toBe('text/plain');
    expect(await readBlobText(media!)).toBe('hello');
    expect(bridge.calls.some((call) => call.method === 'close')).toBe(true);
    store.close();
    await closeAllLocalStores(factory);
  });
});
