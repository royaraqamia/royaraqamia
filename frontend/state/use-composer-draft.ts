'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { DraftsLocalStore, type ComposerDraft } from '@/frontend/api/drafts/local-store';
import { logger } from '@/frontend/shared/logger';
import { GUEST_IDENTITY } from '@/frontend/shared/local-store/identity';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';

/**
 * How long a keystroke waits before it reaches the device. Short enough that a
 * refresh a moment after typing keeps the words, long enough that a sentence
 * does not become one IndexedDB transaction per letter.
 */
export const COMPOSER_DRAFT_DEBOUNCE_MS = 400;

/**
 * The channel one tab uses to tell the others a draft was sent. Only the clear
 * travels: echoing every keystroke would let two open tabs fight over one field.
 */
const COMPOSER_DRAFT_CHANNEL = 'royaraqamia:composer-drafts';

export interface ComposerDraftOptions<A = never> {
  /**
   * False while the field holds something that is not the member's unsent
   * words — an edited message, for one. The words waiting behind the edit are
   * flushed before this turns false; nothing typed after it is stored.
   */
  enabled?: boolean;
  /**
   * Where the draft travels when the composer is a chat's: the local row is
   * still the instant copy, and this seam is the member's other devices. An
   * absent remote keeps the old device-only behaviour (comments, notes, posts).
   */
  remote?: ComposerDraftRemote<A>;
}

/** What the server holds for one scope: the words, and the files a chat staged. */
export interface ComposerDraftSnapshot<A> {
  body: string;
  updatedAt: string;
  attachments?: A;
  /**
   * The thread the server holds for this scope: the scope's own thread for a
   * `chat:` draft, the hidden thread an assistant draft's first file minted
   * (#2420), or null for a words-only assistant draft.
   */
  conversationId?: string | null;
}

/**
 * A chat draft's server seam, injected so the hook stays product-agnostic. The
 * attachment type is the caller's: a chat passes its uploaded files, and a
 * composer with no files never names the type, so the chat contract stays out
 * of the Community composer's bundle.
 */
export interface ComposerDraftRemote<A = never> {
  read(key: string): Promise<ComposerDraftSnapshot<A> | null>;
  /**
   * A partial save: an omitted half keeps what the server holds. The body and
   * the files arrive on their own clocks, and neither may erase the other.
   */
  save(
    key: string,
    body: string | undefined,
    attachments?: A,
    conversationId?: string
  ): Promise<ComposerDraftSnapshot<A> | null>;
  clear(key: string): Promise<void>;
}

export interface ComposerDraftHandle<A = never> {
  /** What the field draws: the stored draft once it has been read. */
  value: string;
  setValue: (value: string) => void;
  /** True once the stored draft has been read, or the store could not open. */
  ready: boolean;
  /** Write the latest value now — the pencil is about to take the field. */
  flush: () => Promise<void>;
  /** The words were sent: forget them here, on the device, and in other tabs. */
  clear: () => Promise<void>;
  /**
   * The files another device staged, read with the words. A composer that has
   * no files leaves it null and never calls the setter.
   */
  attachments: A | null;
  /**
   * Stage or remove files on the server; a quota refusal is thrown, not logged.
   * `key` names the draft the files belong to, so an upload that lands after
   * the member changed screens still writes its own scope and no other. The
   * first assistant upload passes the hidden thread it minted; later saves keep
   * what the server already has.
   */
  setAttachments: (next: A, key?: string, conversationId?: string) => Promise<void>;
  /** The hidden thread the server holds for this scope, read on this device. */
  conversationId: string | null;
}

interface PendingDraft {
  key: string;
  value: string;
}

function broadcastCleared(key: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(COMPOSER_DRAFT_CHANNEL);
    channel.postMessage({ type: 'cleared', key });
  } catch {
    // A tab that cannot open the channel still has its own correct field.
  } finally {
    channel?.close();
  }
}

/**
 * One composer's unsent words, kept on the device as a first-class draft.
 *
 * The state is the field's, exactly as it was before this hook existed; the
 * hook adds two things around it: the value is written to the identity's
 * `drafts__…` Local Store after a short pause (and at once on hide), and a
 * draft left there is read back on the next open. Sending calls {@link
 * clear}, so a refresh after the send cannot resurrect the sentence.
 *
 * A draft has no Outbox intent and no server row: it is the member's own words,
 * not a write waiting for the network. `enabled: false` pauses the hook while
 * the field is being used for something else (an edit), so a message body can
 * never overwrite the sentence the edit displaced.
 */
export function useComposerDraft<A = never>(
  key: string,
  { enabled = true, remote }: ComposerDraftOptions<A> = {}
): ComposerDraftHandle<A> {
  const { identity } = useLocalIdentity();
  const [value, setValueState] = useState('');
  const [ready, setReady] = useState(false);
  /** The files the server holds, restored for the next device (#2419). */
  const [attachments, setAttachmentsState] = useState<A | null>(null);
  const attachmentsRef = useRef<A | null>(null);
  /** True once this device staged or removed files, so a late read cannot undo it. */
  const attachmentsTouchedRef = useRef(false);
  /** The hidden thread an assistant draft's first file minted (#2420). */
  const [conversationId, setConversationIdState] = useState<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);

  const keyRef = useRef(key);
  keyRef.current = key;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  /** The server seam is stable per composer; a ref keeps it out of the read effect. */
  const remoteRef = useRef(remote);
  remoteRef.current = remote;

  const storeRef = useRef<DraftsLocalStore | null>(null);
  /** The newest value the member typed, tagged with the scope it belongs to. */
  const pendingRef = useRef<PendingDraft>({ key, value: '' });
  /** What the store already holds for the current scope. */
  const savedRef = useRef<PendingDraft | null>(null);
  const touchedRef = useRef(false);
  /** A send that landed before the store finished opening must not be undone. */
  const clearedRef = useRef(false);
  /** The previous effect's scope, so a sign-in can carry the words typed as a guest. */
  const previousIdentityRef = useRef(identity);
  const previousKeyRef = useRef(key);

  const write = useCallback(
    async (store: DraftsLocalStore, scopeKey: string, body: string): Promise<void> => {
      try {
        await store.saveDraft(scopeKey, body);
        // A newer keystroke may have arrived while this write was in flight;
        // its value is the one the store now owes, so do not mark the older one.
        if (pendingRef.current.key === scopeKey && pendingRef.current.value === body) {
          savedRef.current = { key: scopeKey, value: body };
        }

        const remote = remoteRef.current;
        if (!remote) return;

        // An empty body is not a draft: the local row is gone, and the server
        // row must go with it so another device cannot resurrect the words.
        if (body.trim().length === 0) {
          await remote.clear(scopeKey);
          return;
        }

        const saved = await remote.save(scopeKey, body);
        if (saved?.conversationId && !conversationIdRef.current) {
          conversationIdRef.current = saved.conversationId;
          setConversationIdState(saved.conversationId);
        }
        if (saved && pendingRef.current.key === scopeKey && pendingRef.current.value === body) {
          // Keep the device's row on the server's clock, so a later open on
          // another device compares the two drafts on one timeline.
          const serverAt = Date.parse(saved.updatedAt);
          if (Number.isFinite(serverAt)) await store.saveDraft(scopeKey, body, serverAt);
        }
      } catch (error) {
        logger.warn('Composer draft write failed', { error: String(error) });
      }
    },
    []
  );

  const setValue = useCallback((next: string) => {
    pendingRef.current = { key: keyRef.current, value: next };
    touchedRef.current = true;
    setValueState(next);
  }, []);

  /**
   * Stage the files on the server now. The upload happened a moment ago; this
   * is what makes the other device see it. A refusal is thrown so the caller
   * can remove the object it just uploaded and keep its own copy staged.
   */
  const setAttachments = useCallback(
    async (next: A, key?: string, threadId?: string): Promise<void> => {
      const scopeKey = key ?? keyRef.current;
      const current = scopeKey === keyRef.current;
      const previous = attachmentsRef.current;
      const previousTouched = attachmentsTouchedRef.current;
      if (current) {
        attachmentsRef.current = next;
        attachmentsTouchedRef.current = true;
        setAttachmentsState(next);
        if (threadId && !conversationIdRef.current) {
          conversationIdRef.current = threadId;
          setConversationIdState(threadId);
        }
      }

      const remote = remoteRef.current;
      if (!remote) return;
      // Only words this device actually wrote travel with the files: an
      // untouched field may still be waiting on the server's copy, and sending
      // its empty string would clear the sentence the other device left.
      const body = current && touchedRef.current ? pendingRef.current.value : undefined;
      try {
        const saved = threadId
          ? await remote.save(scopeKey, body, next, threadId)
          : await remote.save(scopeKey, body, next);
        if (saved?.conversationId && current && !conversationIdRef.current) {
          conversationIdRef.current = saved.conversationId;
          setConversationIdState(saved.conversationId);
        }
      } catch (error) {
        // The optimistic row must not survive a refused save: the caller
        // removes the uploaded objects and keeps the local tiles staged, so a
        // lingering row here drew both copies side by side.
        if (current && attachmentsRef.current === next) {
          attachmentsRef.current = previous;
          attachmentsTouchedRef.current = previousTouched;
          setAttachmentsState(previous);
        }
        throw error;
      }
    },
    []
  );

  const flush = useCallback(async (): Promise<void> => {
    if (!enabledRef.current) return;

    const store = storeRef.current;
    const pending = pendingRef.current;
    if (!store || pending.key !== keyRef.current) return;

    const saved = savedRef.current;
    if (saved?.key === pending.key && saved.value === pending.value) return;
    await write(store, pending.key, pending.value);
  }, [write]);

  const clear = useCallback(async (): Promise<void> => {
    const scopeKey = keyRef.current;
    clearedRef.current = true;
    pendingRef.current = { key: scopeKey, value: '' };
    savedRef.current = { key: scopeKey, value: '' };
    touchedRef.current = false;
    attachmentsRef.current = null;
    attachmentsTouchedRef.current = false;
    conversationIdRef.current = null;
    setConversationIdState(null);
    setValueState('');
    setAttachmentsState(null);

    const store = storeRef.current;
    if (store) {
      await store.deleteDraft(scopeKey);
    } else {
      // The send can beat the store's open. Delete through a short-lived holder
      // so the row a previous mount left cannot come back on the next open.
      try {
        const late = await DraftsLocalStore.open(identityRef.current);
        await late.deleteDraft(scopeKey);
        late.close();
      } catch {
        // No IndexedDB: there is no row to remove.
      }
    }

    const remote = remoteRef.current;
    if (remote) {
      try {
        await remote.clear(scopeKey);
      } catch (error) {
        logger.warn('Composer draft clear failed', { error: String(error) });
      }
    }
    broadcastCleared(scopeKey);
  }, []);

  // The scope's store: read what was left here, and flush what this mount wrote
  // before its lease closes. A scope change (another thread, another post) is a
  // new read; the previous scope's last keystroke is written by its own cleanup.
  useEffect(() => {
    let cancelled = false;
    let opened: DraftsLocalStore | null = null;

    /**
     * A first visit can resolve its session after the field is already on
     * screen: the guest types, the account lands, and the identity changes under
     * the same composer. Those words are the same person's, so they move into
     * the account's namespace instead of vanishing. The reverse (an account
     * becoming a guest, or two accounts swapping) still resets: a shared device
     * must not carry one member's sentence into another's.
     */
    const previousIdentity = previousIdentityRef.current;
    const previousKey = previousKeyRef.current;
    const carryGuestTyping =
      previousIdentity === GUEST_IDENTITY &&
      identity !== GUEST_IDENTITY &&
      previousKey === key &&
      touchedRef.current &&
      pendingRef.current.key === key &&
      pendingRef.current.value.trim().length > 0;

    previousIdentityRef.current = identity;
    previousKeyRef.current = key;
    clearedRef.current = false;
    savedRef.current = null;
    attachmentsRef.current = null;
    attachmentsTouchedRef.current = false;
    conversationIdRef.current = null;
    setAttachmentsState(null);
    setConversationIdState(null);

    if (!carryGuestTyping) {
      touchedRef.current = false;
      pendingRef.current = { key, value: '' };
      setReady(false);
      setValueState('');
    }

    DraftsLocalStore.open(identity)
      .then(async (store) => {
        opened = store;
        if (cancelled) return store.close();
        storeRef.current = store;
        let record: ComposerDraft | null = null;

        if (clearedRef.current) {
          // clear() landed first — the row it was meant to remove may still be
          // there from the previous mount, and must not be drawn again.
          await store.deleteDraft(key);
        } else if (carryGuestTyping) {
          // Keep the field's words and write them into the account's namespace.
          const body = pendingRef.current.value;
          await store.saveDraft(key, body);
          if (cancelled) return;
          if (clearedRef.current) {
            // The send landed while the carry was in flight; it wins.
            await store.deleteDraft(key);
            setValueState('');
          } else {
            savedRef.current = { key, value: body };
            setValueState(body);
          }
        } else {
          record = await store.getDraft(key);
          if (cancelled) return;

          if (!touchedRef.current) {
            const body = record?.body ?? '';
            pendingRef.current = { key, value: body };
            savedRef.current = { key, value: body };
            setValueState(body);
          }
        }
        setReady(true);

        const remote = remoteRef.current;
        if (remote && !clearedRef.current && !carryGuestTyping) {
          const local = record;
          void remote
            .read(key)
            .then(async (found) => {
              if (cancelled || clearedRef.current) return;

              // The files are the server's, not this device's words: a member
              // who started typing here still wants the chips the other device
              // staged. Only a device that already staged its own files wins.
              if (
                found?.attachments !== undefined &&
                !attachmentsTouchedRef.current &&
                !carryGuestTyping
              ) {
                attachmentsRef.current = found.attachments;
                setAttachmentsState(found.attachments);
              }

              // The hidden thread a first file minted is the server's, and the
              // other device needs it to upload into the same one (#2420).
              if (found?.conversationId && !conversationIdRef.current) {
                conversationIdRef.current = found.conversationId;
                setConversationIdState(found.conversationId);
              }

              if (touchedRef.current) return;

              // The server has no copy: a draft typed before this device ever
              // synced (or while another device was offline) still travels.
              if (!found) {
                if (local && local.body.trim().length > 0) {
                  await write(store, key, local.body);
                }
                return;
              }

              const body = found.body;
              if (body.trim().length === 0) return;

              const parsed = Date.parse(found.updatedAt);
              const remoteAt = Number.isFinite(parsed) ? parsed : 0;
              const localAt = local?.updatedAt ?? 0;

              // The device's unsent words are newer than the server's copy:
              // push them instead of losing what the member just typed.
              if (
                local &&
                local.body.trim().length > 0 &&
                local.body !== body &&
                localAt > remoteAt
              ) {
                await write(store, key, local.body);
                return;
              }

              // Same words on both sides: keep the device row on the server's
              // clock, so the next comparison is not skewed by this machine.
              if (local && local.body === body) {
                if (remoteAt > localAt) await store.saveDraft(key, body, remoteAt);
                savedRef.current = { key, value: body };
                return;
              }

              // No local words, or the server wrote last: adopt the server's.
              if (!local || remoteAt >= localAt) {
                pendingRef.current = { key, value: body };
                savedRef.current = { key, value: body };
                setValueState(body);
                if (remoteAt > 0) await store.saveDraft(key, body, remoteAt);
              }
            })
            .catch((error) => logger.warn('Composer draft read failed', { error: String(error) }));
        }

        void store
          .prune()
          .catch((error) => logger.warn('Composer draft prune failed', { error: String(error) }));
      })
      .catch((error) => {
        if (cancelled) return;
        // A browser with no IndexedDB keeps the field usable, just not durable.
        logger.warn('Composer draft store could not open', { error: String(error) });
        setReady(true);
      });

    return () => {
      cancelled = true;

      const store = storeRef.current;
      const pending = pendingRef.current;
      const saved = savedRef.current;
      const unsaved =
        pending.key === key && (!saved || saved.key !== key || saved.value !== pending.value);
      const writable = store ?? opened;
      if (enabledRef.current && unsaved && writable) {
        void write(writable, key, pending.value);
      }

      if (opened) opened.close();
      if (storeRef.current === opened) storeRef.current = null;
    };
  }, [identity, key, write]);

  // The debounce: what the member typed, once the typing rests.
  useEffect(() => {
    if (!ready || !enabled) return undefined;

    const pending = pendingRef.current;
    if (pending.key !== key) return undefined;
    const saved = savedRef.current;
    if (saved?.key === key && saved.value === pending.value) return undefined;

    const timer = setTimeout(() => {
      const store = storeRef.current;
      if (store) void write(store, key, pendingRef.current.value);
    }, COMPOSER_DRAFT_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [value, ready, enabled, key, write]);

  // Closing the tab or putting the phone away must not wait for the debounce.
  useEffect(() => {
    const onHide = () => void flush();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flush();
    };

    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void flush();
    };
  }, [flush]);

  // A send in another tab clears this one's field too, so a refresh here does
  // not bring back a sentence the member already sent somewhere else.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(COMPOSER_DRAFT_CHANNEL);
    } catch {
      return undefined;
    }

    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; key?: unknown } | null;
      if (data?.type !== 'cleared' || data.key !== keyRef.current) return;

      pendingRef.current = { key: keyRef.current, value: '' };
      savedRef.current = { key: keyRef.current, value: '' };
      touchedRef.current = false;
      attachmentsRef.current = null;
      attachmentsTouchedRef.current = false;
      conversationIdRef.current = null;
      setValueState('');
      setAttachmentsState(null);
      setConversationIdState(null);
    };

    return () => channel?.close();
  }, [key]);

  return {
    value,
    setValue,
    ready,
    flush,
    clear,
    attachments,
    setAttachments,
    conversationId,
  };
}

export interface ComposerRecordDraftOptions<T> {
  /** False while the form is showing something that is not the member's draft. */
  enabled?: boolean;
  /** A record with nothing in it is no draft; the row is removed instead. */
  isEmpty?: (value: T) => boolean;
}

export interface ComposerRecordDraftHandle<T> {
  /** What the form draws: the stored draft once it has been read, otherwise `initial`. */
  value: T;
  setValue: (next: T) => void;
  ready: boolean;
  /** True once the read has been applied, so an uncontrolled editor can mount on it. */
  hydrated: boolean;
  /** True while this scope holds a draft, typed now or read from the device. */
  hasDraft: boolean;
  flush: () => Promise<void>;
  /** Return an untouched form to the record it edits, without touching the store. */
  reseed: () => void;
  /** The draft was saved (or thrown away): forget it here, on the device, and in other tabs. */
  clear: () => Promise<void>;
}

/**
 * A multi-field composer's draft — a deck's title and description, a card's kind
 * and two sides — kept in the same device record as the single-field hook above.
 *
 * The record is stored as JSON in the row's body, so a card never restores a
 * back without the front it was written beside, and one write covers the whole
 * form. The value is the form's own state: the hook reads a draft on open, falls
 * back to `initial` when there is none, and keeps the store live as the fields
 * change.
 *
 * The scope is the mount's — the caller keys the form by the record it edits —
 * so a different card is a different mount and a different read. A dialog that
 * stays mounted across opens calls {@link ComposerRecordDraftHandle.reseed} when
 * it opens, which refreshes an untouched, draft-less form with the record's
 * latest values without touching the store.
 */
export function useComposerRecordDraft<T>(
  key: string,
  initial: T,
  { enabled = true, isEmpty }: ComposerRecordDraftOptions<T> = {}
): ComposerRecordDraftHandle<T> {
  // The scope is the mount's: a dialog's body is keyed by the record it edits,
  // so a different card is a different mount and a different read.
  const text = useComposerDraft(key, { enabled });
  const [value, setValueState] = useState<T>(initial);
  const [hydrated, setHydrated] = useState(false);

  const initialRef = useRef(initial);
  initialRef.current = initial;
  const isEmptyRef = useRef(isEmpty);
  isEmptyRef.current = isEmpty;
  /** The encoding this hook last handed the store, so its echo is not re-adopted. */
  const lastSentRef = useRef('');

  // A draft on the device wins over the record the form opened with. An empty
  // row is what the store keeps when the form is wiped, not a value to adopt.
  useEffect(() => {
    if (!text.ready) return;

    if (text.value !== '' && text.value !== lastSentRef.current) {
      try {
        setValueState(JSON.parse(text.value) as T);
      } catch {
        // A row that is not this form's shape is ignored, not thrown away.
      }
    }
    setHydrated(true);
  }, [text.ready, text.value]);

  const setValue = useCallback(
    (next: T) => {
      setValueState(next);
      const encoded = isEmptyRef.current?.(next) ? '' : JSON.stringify(next);
      lastSentRef.current = encoded;
      text.setValue(encoded);
    },
    [text]
  );

  const reseed = useCallback(() => {
    if (text.value !== '') return;
    setValueState(initialRef.current);
  }, [text]);

  const clear = useCallback(async () => {
    setValueState(initialRef.current);
    lastSentRef.current = '';
    await text.clear();
  }, [text]);

  return {
    value,
    setValue,
    ready: text.ready,
    hydrated,
    hasDraft: text.value !== '',
    flush: text.flush,
    reseed,
    clear,
  };
}
