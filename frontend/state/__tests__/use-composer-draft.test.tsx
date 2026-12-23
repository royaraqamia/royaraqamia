import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: session.user, isLoading: false }),
}));

import { DraftsLocalStore, chatDraftKey, deckDraftKey } from '@/frontend/api/drafts/local-store';
import { useComposerDraft, useComposerRecordDraft } from '@/frontend/state/use-composer-draft';
import {
  GUEST_IDENTITY,
  userIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import type { ChatAttachmentInput } from '@/shared/contracts/chat';

const session = vi.hoisted(() => ({
  user: { id: 'u-1' } as { id: string } | null,
}));

const IDENTITY = userIdentity('u-1');
const KEY = chatDraftKey('c-1');

let factory: IDBFactory;

beforeEach(() => {
  factory = new IDBFactory();
  session.user = { id: 'u-1' };
  window.localStorage.clear();
  // The hook opens the store through the page's own factory, not a test one.
  Object.defineProperty(globalThis, 'indexedDB', {
    value: factory,
    configurable: true,
    writable: true,
  });
});

async function storedIn(identity: LocalIdentity, key = KEY): Promise<string | null> {
  const store = await DraftsLocalStore.open(identity, factory);
  const draft = await store.getDraft(key);
  store.close();
  return draft?.body ?? null;
}

function stored(key = KEY): Promise<string | null> {
  return storedIn(IDENTITY, key);
}

async function ready(result: { current: { ready: boolean } }) {
  await waitFor(() => expect(result.current.ready).toBe(true));
}

/**
 * The composer's draft is a device record now: a keystroke lands after the
 * debounce, a fresh mount reads it back, and a send removes it. WhatsApp's
 * promise, without a server row (ADR-0028, ADR-0181).
 */
describe('useComposerDraft', () => {
  it('keeps what was typed and hands it back to a fresh mount', async () => {
    const first = renderHook(() => useComposerDraft(KEY));
    await ready(first.result);

    act(() => first.result.current.setValue('سطر لم يُرسل'));
    await waitFor(async () => expect(await stored()).toBe('سطر لم يُرسل'));
    first.unmount();

    const second = renderHook(() => useComposerDraft(KEY));
    await ready(second.result);
    await waitFor(() => expect(second.result.current.value).toBe('سطر لم يُرسل'));
  });

  it('flushes at once when the pencil is about to take the field', async () => {
    const hook = renderHook(() => useComposerDraft(KEY));
    await ready(hook.result);

    act(() => hook.result.current.setValue('قبل التحرير'));
    await act(async () => hook.result.current.flush());

    expect(await stored()).toBe('قبل التحرير');
  });

  it('does not let an edit overwrite the unsent draft behind it', async () => {
    const hook = renderHook(({ enabled }) => useComposerDraft(KEY, { enabled }), {
      initialProps: { enabled: true },
    });
    await ready(hook.result);
    act(() => hook.result.current.setValue('النصّ المنتظر'));
    await act(async () => hook.result.current.flush());

    // The field now holds the message being edited; the draft hook is paused.
    hook.rerender({ enabled: false });
    act(() => hook.result.current.setValue('نصّ الرسالة المعدَّلة'));
    await new Promise((resolve) => setTimeout(resolve, 500));
    hook.unmount();

    expect(await stored()).toBe('النصّ المنتظر');
  });

  it('forgets the words on send, and a fresh mount does not bring them back', async () => {
    const first = renderHook(() => useComposerDraft(KEY));
    await ready(first.result);
    act(() => first.result.current.setValue('أُرسلت'));
    await act(async () => first.result.current.clear());

    expect(first.result.current.value).toBe('');
    expect(await stored()).toBeNull();
    first.unmount();

    const second = renderHook(() => useComposerDraft(KEY));
    await ready(second.result);
    expect(second.result.current.value).toBe('');
  });

  it('flushes on pagehide, before the debounce has a chance', async () => {
    const hook = renderHook(() => useComposerDraft(KEY));
    await ready(hook.result);
    act(() => hook.result.current.setValue('قبل الإغلاق'));

    act(() => window.dispatchEvent(new Event('pagehide')));

    await waitFor(async () => expect(await stored()).toBe('قبل الإغلاق'));
  });

  it('moves to another scope, keeping each draft in its own row', async () => {
    const other = chatDraftKey('c-2');
    const hook = renderHook(({ key }) => useComposerDraft(key), {
      initialProps: { key: KEY },
    });
    await ready(hook.result);
    act(() => hook.result.current.setValue('لمحادثة أولى'));

    hook.rerender({ key: other });
    await ready(hook.result);

    expect(hook.result.current.value).toBe('');
    expect(await stored(KEY)).toBe('لمحادثة أولى');
    expect(await stored(other)).toBeNull();
  });

  it('carries guest words into the account whose session landed after them', async () => {
    session.user = null;
    const hook = renderHook(() => useComposerDraft(KEY));
    await ready(hook.result);
    expect(await storedIn(GUEST_IDENTITY)).toBeNull();

    act(() => hook.result.current.setValue('كتبتُ قبل أن تصل الجلسة'));
    session.user = { id: 'u-1' };
    hook.rerender();

    await waitFor(async () => expect(await storedIn(IDENTITY)).toBe('كتبتُ قبل أن تصل الجلسة'));
    expect(hook.result.current.value).toBe('كتبتُ قبل أن تصل الجلسة');
    // The guest row may remain as its own copy; the account's is the live one.
    expect(await storedIn(GUEST_IDENTITY)).toBe('كتبتُ قبل أن تصل الجلسة');
  });
});

/**
 * The chat composer's draft also lives on the server, so another device finds
 * the sentence. The device row is still the instant copy; the remote is the
 * shared one, and a newer side wins.
 */
describe('useComposerDraft remote', () => {
  function remoteOf(initial: { body: string; updatedAt: string } | null = null) {
    let current = initial;
    const read = vi.fn(async () => current);
    const save = vi.fn(async (_key: string, body: string) => {
      current = { body, updatedAt: new Date().toISOString() };
      return current;
    });
    const clear = vi.fn(async () => {
      current = null;
    });
    return { remote: { read, save, clear }, read, save, clear };
  }

  it('adopts the server’s words on a device that holds none', async () => {
    const server = remoteOf({
      body: 'كتبتُها على الهاتف',
      updatedAt: '2026-12-12T10:00:00.000Z',
    });

    const hook = renderHook(() => useComposerDraft(KEY, { remote: server.remote }));
    await ready(hook.result);

    await waitFor(() => expect(hook.result.current.value).toBe('كتبتُها على الهاتف'));
    expect(await stored()).toBe('كتبتُها على الهاتف');
  });

  it('pushes the device’s newer words instead of losing them', async () => {
    const first = renderHook(() => useComposerDraft(KEY));
    await ready(first.result);
    act(() => first.result.current.setValue('كتبتُها هنا'));
    await act(async () => first.result.current.flush());
    first.unmount();

    const server = remoteOf({
      body: 'نسخة قديمة',
      updatedAt: '2000-01-01T00:00:00.000Z',
    });
    const second = renderHook(() => useComposerDraft(KEY, { remote: server.remote }));
    await ready(second.result);

    await waitFor(() => expect(server.save).toHaveBeenCalledWith(KEY, 'كتبتُها هنا'));
    expect(second.result.current.value).toBe('كتبتُها هنا');
  });

  it('uploads a device draft the server has never seen', async () => {
    const first = renderHook(() => useComposerDraft(KEY));
    await ready(first.result);
    act(() => first.result.current.setValue('لم يصل الخادم بعد'));
    await act(async () => first.result.current.flush());
    first.unmount();

    const server = remoteOf(null);
    const second = renderHook(() => useComposerDraft(KEY, { remote: server.remote }));
    await ready(second.result);

    await waitFor(() => expect(server.save).toHaveBeenCalledWith(KEY, 'لم يصل الخادم بعد'));
  });

  it('saves each pause to the server', async () => {
    const server = remoteOf();
    const hook = renderHook(() => useComposerDraft(KEY, { remote: server.remote }));
    await ready(hook.result);

    act(() => hook.result.current.setValue('سطر جديد'));
    await waitFor(() => expect(server.save).toHaveBeenCalledWith(KEY, 'سطر جديد'));
  });

  it('restores the files another device staged, and stages through the same seam', async () => {
    const files = [
      {
        storagePath: 'c-1/u-1/a.png',
        fileName: 'صورة.png',
        mimeType: 'image/png',
        byteSize: 3,
      },
    ];
    let current: { body: string; updatedAt: string; attachments: typeof files } | null = {
      body: 'سطر',
      updatedAt: '2026-12-12T10:00:00.000Z',
      attachments: files,
    };
    const save = vi.fn(
      async (_key: string, body: string | undefined, attachments?: typeof files) => {
        current = {
          body: body ?? current?.body ?? '',
          updatedAt: new Date().toISOString(),
          attachments: attachments ?? current?.attachments ?? [],
        };
        return current;
      }
    );
    const remote = {
      read: vi.fn(async () => current),
      save,
      clear: vi.fn(async () => {
        current = null;
      }),
    };

    const hook = renderHook(() => useComposerDraft(KEY, { remote }));
    await ready(hook.result);
    await waitFor(() => expect(hook.result.current.value).toBe('سطر'));
    expect(hook.result.current.attachments).toEqual(files);

    await act(async () => hook.result.current.setAttachments(files));
    // The field was never touched here, so the server keeps its own words.
    expect(save).toHaveBeenCalledWith(KEY, undefined, files);
  });

  it('reads the hidden thread a first assistant file minted, and carries a new one', async () => {
    const files = [
      {
        storagePath: 'c-hidden/u-1/a.png',
        fileName: 'صورة.png',
        mimeType: 'image/png',
        byteSize: 3,
      },
    ];
    let current: {
      body: string;
      updatedAt: string;
      attachments: typeof files;
      conversationId: string | null;
    } = {
      body: '',
      updatedAt: '2026-12-12T10:00:00.000Z',
      attachments: files,
      conversationId: 'c-hidden',
    };
    const save = vi.fn(
      async (
        _key: string,
        _body: string | undefined,
        attachments?: typeof files,
        conversationId?: string
      ) => {
        current = {
          ...current,
          attachments: attachments ?? current.attachments,
          conversationId: conversationId ?? current.conversationId,
        };
        return current;
      }
    );
    const remote = {
      read: vi.fn(async () => current),
      save,
      clear: vi.fn(async () => {
        current = { ...current, attachments: [], conversationId: null };
      }),
    };

    const hook = renderHook(() => useComposerDraft(KEY, { remote }));
    await ready(hook.result);
    await waitFor(() => expect(hook.result.current.conversationId).toBe('c-hidden'));

    await act(async () => hook.result.current.setAttachments(files, undefined, 'c-minted'));
    expect(save).toHaveBeenCalledWith(KEY, undefined, files, 'c-minted');
    // The first thread wins; a second id never moves the draft.
    expect(hook.result.current.conversationId).toBe('c-hidden');
  });

  it('rolls back staged attachments when the server refuses the draft save', async () => {
    const previous: ChatAttachmentInput[] = [
      {
        storagePath: 'c-1/u-1/old.png',
        fileName: 'قديمة.png',
        mimeType: 'image/png',
        byteSize: 3,
      },
    ];
    const staged: ChatAttachmentInput[] = [
      ...previous,
      {
        storagePath: 'c-1/u-1/new.pdf',
        fileName: 'جديد.pdf',
        mimeType: 'application/pdf',
        byteSize: 4,
      },
    ];
    const save = vi.fn(async (): Promise<never> => {
      throw new Error('refused');
    });
    const remote = {
      read: vi.fn(async () => ({
        body: 'سطر',
        updatedAt: '2026-12-12T10:00:00.000Z',
        attachments: previous,
      })),
      save,
      clear: vi.fn(async () => undefined),
    };

    const hook = renderHook(() => useComposerDraft(KEY, { remote }));
    await ready(hook.result);
    await waitFor(() => expect(hook.result.current.attachments).toEqual(previous));

    let failure: unknown;
    await act(async () => {
      try {
        await hook.result.current.setAttachments(staged);
      } catch (error) {
        failure = error;
      }
    });

    expect(failure).toBeInstanceOf(Error);
    expect(save).toHaveBeenCalledWith(KEY, undefined, staged);
    expect(hook.result.current.attachments).toEqual(previous);
  });

  it('clears the server row when the words are sent or wiped', async () => {
    const server = remoteOf();
    const hook = renderHook(() => useComposerDraft(KEY, { remote: server.remote }));
    await ready(hook.result);

    act(() => hook.result.current.setValue('أُرسلت'));
    await act(async () => hook.result.current.flush());
    await act(async () => hook.result.current.clear());

    expect(server.clear).toHaveBeenCalledWith(KEY);

    act(() => hook.result.current.setValue('سأمسحها'));
    await act(async () => hook.result.current.flush());
    act(() => hook.result.current.setValue(''));
    await waitFor(() => expect(server.clear).toHaveBeenCalledTimes(2));
  });
});

/**
 * A composer with more than one field — a deck, a card — keeps one record, so a
 * half-written card restores its kind and both sides together (#2376, ADR-0264).
 */
describe('useComposerRecordDraft', () => {
  const KEY = deckDraftKey('deck-1');
  const INITIAL = { title: 'المجموعة', description: '' };
  const EMPTY = (value: { title: string; description: string }) =>
    value.title.trim() === '' && value.description.trim() === '';

  it('hands the whole record back to a fresh mount', async () => {
    const first = renderHook(() => useComposerRecordDraft(KEY, INITIAL, { isEmpty: EMPTY }));
    await ready(first.result);

    act(() => first.result.current.setValue({ title: 'أحاديث', description: 'ما حفظت' }));
    await act(async () => first.result.current.flush());
    first.unmount();

    const second = renderHook(() =>
      useComposerRecordDraft(KEY, { title: '', description: '' }, { isEmpty: EMPTY })
    );
    await ready(second.result);
    await waitFor(() =>
      expect(second.result.current.value).toEqual({ title: 'أحاديث', description: 'ما حفظت' })
    );
    expect(second.result.current.hasDraft).toBe(true);
  });

  it('opens on the record it was given when the device holds no draft', async () => {
    const hook = renderHook(() => useComposerRecordDraft(KEY, INITIAL, { isEmpty: EMPTY }));
    await ready(hook.result);

    expect(hook.result.current.value).toEqual(INITIAL);
    expect(hook.result.current.hasDraft).toBe(false);
  });

  it('treats a record with nothing in it as no draft at all', async () => {
    const hook = renderHook(() => useComposerRecordDraft(KEY, INITIAL, { isEmpty: EMPTY }));
    await ready(hook.result);

    act(() => hook.result.current.setValue({ title: '  ', description: '\n' }));
    await act(async () => hook.result.current.flush());

    expect(await stored(KEY)).toBeNull();
    expect(hook.result.current.hasDraft).toBe(false);
  });

  it('throws the draft away and returns the form to the record it edits', async () => {
    const hook = renderHook(() => useComposerRecordDraft(KEY, INITIAL, { isEmpty: EMPTY }));
    await ready(hook.result);
    act(() => hook.result.current.setValue({ title: 'معدَّل', description: 'مؤقّت' }));
    await act(async () => hook.result.current.flush());

    await act(async () => hook.result.current.clear());

    expect(hook.result.current.value).toEqual(INITIAL);
    expect(await stored(KEY)).toBeNull();
  });

  it('keeps each deck’s half-written composer in its own row', async () => {
    const other = deckDraftKey('deck-2');
    const hook = renderHook(() => useComposerRecordDraft(KEY, INITIAL, { isEmpty: EMPTY }));
    await ready(hook.result);
    act(() => hook.result.current.setValue({ title: 'أولى', description: '' }));
    await act(async () => hook.result.current.flush());

    const second = renderHook(() => useComposerRecordDraft(other, INITIAL, { isEmpty: EMPTY }));
    await ready(second.result);
    expect(second.result.current.value).toEqual(INITIAL);

    expect(JSON.parse((await stored(KEY)) ?? '{}')).toEqual({ title: 'أولى', description: '' });
    expect(await stored(other)).toBeNull();
  });
});
