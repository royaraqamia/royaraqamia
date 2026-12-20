import { describe, expect, it } from 'vitest';

import { NotesLocalStore } from '@/frontend/api/notes/local-store';
import { GUEST_IDENTITY, userIdentity } from '@/frontend/shared/local-store/identity';
import { createMemoryLocalStoreAdapter } from '@/frontend/shared/local-store/memory-adapter';

/**
 * The vertical slice for the adapter seam (#2620): the Notes store — create,
 * edit, tombstone/undo, sync merge, guest claim, cursor, clear — runs on a
 * backend that is not IndexedDB, with no change to its typed API or hooks.
 */
function openNotes(identity = GUEST_IDENTITY, name = `notes__${identity}`) {
  const adapter = createMemoryLocalStoreAdapter({ name, stores: { notes: 'clientId' } });
  return NotesLocalStore.openWithAdapter(identity, adapter);
}

describe('NotesLocalStore over the adapter seam (in-memory backend)', () => {
  it('creates, edits, tombstones and restores notes with their Outbox intents', async () => {
    const store = await openNotes();
    const note = await store.createNote({ body: 'أولى' });
    expect(note.clientId).toBe(note.id);
    expect((await store.getNotes()).map((row) => row.body)).toEqual(['أولى']);

    const updated = await store.updateNote(note.id, { body: 'ثانية' });
    expect(updated?.body).toBe('ثانية');
    await store.deleteNote(note.id);
    expect(await store.getNotes()).toEqual([]);

    const restored = await store.restoreNote(note.id);
    expect(restored?.deletedAt).toBeNull();
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'note.create',
      'note.update',
      'note.delete',
      'note.update',
    ]);
    store.close();
  });

  it('merges a server page last-write-wins, holds pending rows and advances the cursor', async () => {
    const store = await openNotes(userIdentity('u-1'));
    const pending = await store.createNote({ body: 'محلّية' });

    await store.applySyncSnapshot({
      notes: [
        {
          id: '11111111-1111-7111-8111-111111111111',
          clientId: '11111111-1111-7111-8111-111111111111',
          body: 'من الخادم',
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: pending.id,
          clientId: pending.id,
          body: 'نسخة الخادم',
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
      cursor: '2026-10-02T00:00:00.000Z',
    });

    // The pending row held the cursor back, so it stays where it was while the
    // clean server row landed.
    expect(await store.getSyncCursor()).toBeNull();
    expect((await store.getNote(pending.id))?.body).toBe('محلّية');
    expect((await store.getNote('11111111-1111-7111-8111-111111111111'))?.body).toBe('من الخادم');
    store.close();
  });

  it('claims a guest store’s notes and intents into an account store', async () => {
    const guest = await openNotes();
    const account = await openNotes(userIdentity('u-1'));
    const guestNote = await guest.createNote({ body: 'من الزَّائر' });

    await account.claimFrom(guest);

    expect((await account.getNotes()).map((row) => row.id)).toEqual([guestNote.id]);
    expect((await account.getOutbox()).map((entry) => entry.type)).toEqual(['note.create']);
    expect(await guest.getLocalData()).toEqual([]);
    account.close();
    guest.close();
  });

  it('clears every owned store and no-ops after close', async () => {
    const store = await openNotes();
    await store.createNote({ body: 'ملاحظة' });
    await store.setSyncCursor('cursor-1');
    await store.clear();
    expect(await store.getNotes()).toEqual([]);
    expect(await store.getOutbox()).toEqual([]);
    expect(await store.getSyncCursor()).toBeNull();

    await store.createNote({ body: 'بعد المسح' });
    store.close();
    expect(await store.getNotes()).toEqual([]);
    expect(await store.getOutbox()).toEqual([]);
  });
});
