import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  COMPOSER_DRAFT_RETENTION_MS,
  DraftsLocalStore,
  assistantDraftKey,
  cardDraftKey,
  chatDraftKey,
  commentDraftKey,
  deckDraftKey,
  noteDraftKey,
  postDraftKey,
} from '@/frontend/api/drafts/local-store';
import { GUEST_IDENTITY, userIdentity } from '@/frontend/shared/local-store/identity';

let factory: IDBFactory;

beforeEach(() => {
  factory = new IDBFactory();
});

function open(identity = GUEST_IDENTITY) {
  return DraftsLocalStore.open(identity, factory);
}

describe('DraftsLocalStore', () => {
  it('keeps the words exactly as the member typed them', async () => {
    const store = await open();
    const key = chatDraftKey('c-1');

    await store.saveDraft(key, '  سطر أوّل\nسطر ثانٍ  ', 1_000);

    const draft = await store.getDraft(key);
    expect(draft).toMatchObject({
      key,
      scope: 'chat',
      body: '  سطر أوّل\nسطر ثانٍ  ',
      updatedAt: 1_000,
    });
    store.close();
  });

  it('reads back the one scope that asked, and nothing else', async () => {
    const store = await open();
    await store.saveDraft(chatDraftKey('c-1'), 'أهلًا');
    await store.saveDraft(commentDraftKey('p-1'), 'تعليق');
    await store.saveDraft(assistantDraftKey(null), 'سؤال');
    await store.saveDraft(assistantDraftKey('nour'), 'سؤال لنور');

    expect((await store.getDraft(chatDraftKey('c-1')))?.body).toBe('أهلًا');
    expect((await store.getDraft(commentDraftKey('p-1')))?.body).toBe('تعليق');
    expect((await store.getDraft(assistantDraftKey(null)))?.body).toBe('سؤال');
    expect((await store.getDraft(assistantDraftKey('nour')))?.body).toBe('سؤال لنور');
    expect(await store.getDraft(chatDraftKey('c-2'))).toBeNull();
    store.close();
  });

  it('treats a body with no letters as no draft at all', async () => {
    const store = await open();
    const key = commentDraftKey('p-1');
    await store.saveDraft(key, 'كلام');
    expect(await store.getDraft(key)).not.toBeNull();

    await store.saveDraft(key, '   \n  ');
    expect(await store.getDraft(key)).toBeNull();
    store.close();
  });

  it('deletes the row when the words are sent', async () => {
    const store = await open();
    const key = chatDraftKey('c-1');
    await store.saveDraft(key, 'ترسل');

    await store.deleteDraft(key);
    expect(await store.getDraft(key)).toBeNull();
    store.close();
  });

  it('partitions drafts by identity, so a shared device cannot leak one', async () => {
    const guest = await open();
    await guest.saveDraft(commentDraftKey('p-1'), 'كلام الزائر');
    guest.close();

    const account = await open(userIdentity('u-1'));
    expect(await account.getDraft(commentDraftKey('p-1'))).toBeNull();
    account.close();

    const guestAgain = await open();
    expect((await guestAgain.getDraft(commentDraftKey('p-1')))?.body).toBe('كلام الزائر');
    guestAgain.close();
  });

  it('prunes a draft untouched for the retention window, and only that one', async () => {
    const store = await open();
    const now = Date.UTC(2026, 11, 11);
    const stale = now - COMPOSER_DRAFT_RETENTION_MS - 1;
    const fresh = now - COMPOSER_DRAFT_RETENTION_MS + 1;

    await store.saveDraft(chatDraftKey('old'), 'قديم', stale);
    await store.saveDraft(chatDraftKey('new'), 'جديد', fresh);

    await expect(store.prune(now)).resolves.toBe(1);
    expect(await store.getDraft(chatDraftKey('old'))).toBeNull();
    expect((await store.getDraft(chatDraftKey('new')))?.body).toBe('جديد');
    store.close();
  });

  it('refuses a key that names no composer', async () => {
    const store = await open();
    await expect(store.saveDraft('elsewhere:1', 'كلام')).rejects.toThrow(
      'unknown composer draft key: elsewhere:1'
    );
    store.close();
  });

  it('empties every draft on a hard reset', async () => {
    const store = await open();
    await store.saveDraft(chatDraftKey('c-1'), 'أول');
    await store.saveDraft(commentDraftKey('p-1'), 'ثان');

    await store.clear();
    expect(await store.getDraft(chatDraftKey('c-1'))).toBeNull();
    expect(await store.getDraft(commentDraftKey('p-1'))).toBeNull();
    store.close();
  });
});

describe('the composers with more than one field', () => {
  it('names one row per note, deck and card composer', async () => {
    const store = await open();
    await store.saveDraft(postDraftKey(), 'مسودّة منشور');
    await store.saveDraft(noteDraftKey(), 'مسودّة ملاحظة');
    await store.saveDraft(deckDraftKey(null), '{"title":"مسودّة"}');
    await store.saveDraft(deckDraftKey('deck-1'), '{"title":"تعديل"}');
    await store.saveDraft(cardDraftKey(null, 'deck-1'), '{"front":"سؤال"}');
    await store.saveDraft(cardDraftKey('card-1', 'deck-1'), '{"front":"تعديل"}');

    expect((await store.getDraft(postDraftKey()))?.scope).toBe('post');
    expect((await store.getDraft(noteDraftKey()))?.scope).toBe('note');
    expect((await store.getDraft(deckDraftKey(null)))?.scope).toBe('deck');
    expect((await store.getDraft(deckDraftKey('deck-1')))?.scope).toBe('deck');
    expect((await store.getDraft(cardDraftKey(null, 'deck-1')))?.scope).toBe('card');
    expect((await store.getDraft(cardDraftKey('card-1', 'deck-1')))?.scope).toBe('card');
    store.close();
  });
});
