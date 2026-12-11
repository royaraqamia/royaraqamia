import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: session.user, isLoading: false }),
}));

import { DraftsLocalStore, chatDraftKey } from '@/frontend/api/drafts/local-store';
import { useComposerDraft } from '@/frontend/state/use-composer-draft';
import {
  GUEST_IDENTITY,
  userIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';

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
