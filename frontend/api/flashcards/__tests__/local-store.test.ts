import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Flashcard, FlashcardDeck } from '@/shared/contracts/flashcards';
import { FlashcardsLocalStore } from '@/frontend/api/flashcards/local-store';
import { GUEST_IDENTITY, userIdentity } from '@/frontend/shared/local-store/identity';
import { PlanCapReachedError } from '@/frontend/shared/plans/plan-limits';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let factory: IDBFactory;

beforeEach(() => {
  factory = new IDBFactory();
});

function open(identity = GUEST_IDENTITY) {
  return FlashcardsLocalStore.open(identity, factory);
}

function serverDeck(overrides: Partial<FlashcardDeck> & { id: string }): FlashcardDeck {
  return {
    clientId: overrides.id,
    title: 'من الخادم',
    description: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

function serverCard(overrides: Partial<Flashcard> & { id: string; deckId: string }): Flashcard {
  return {
    clientId: overrides.id,
    kind: 'basic',
    front: 'سؤال',
    back: 'جواب',
    state: 'new',
    dueAt: null,
    stability: null,
    difficulty: null,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('FlashcardsLocalStore', () => {
  it('creates a deck with a client-minted id and queues a create intent', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });

    expect(deck.id).toMatch(UUID_RE);
    expect(deck.clientId).toBe(deck.id);
    expect(deck.deletedAt).toBeNull();
    expect(await store.getDecks()).toHaveLength(1);

    const outbox = await store.getOutbox();
    expect(outbox.map((entry) => entry.type)).toEqual(['deck.create']);
    expect(outbox[0]?.payload).toMatchObject({ clientId: deck.id, title: 'الحفظ' });
    store.close();
  });

  it('creates a card at the top of the ladder and queues a create intent', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });
    const card = await store.createCard(deck.id, { front: 'ما هو؟', back: 'هو' });

    expect(card.state).toBe('new');
    expect(card.dueAt).toBeNull();
    expect(card.reps).toBe(0);
    expect(await store.getCards(deck.id)).toHaveLength(1);

    const types = (await store.getOutbox()).map((entry) => entry.type);
    expect(types).toEqual(['deck.create', 'card.create']);
    store.close();
  });

  it('refuses a cloze card with no marker', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });

    await expect(
      store.createCard(deck.id, { kind: 'cloze', front: 'بلا فراغ' })
    ).rejects.toMatchObject({ reason: 'cloze-marker' });
    expect(await store.getCards(deck.id)).toHaveLength(0);
    store.close();
  });

  it('grades a card, writes the log row and queues one review', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });
    const card = await store.createCard(deck.id, { front: 'سؤال', back: 'جواب' });

    const graded = await store.recordReview(card.id, 3, new Date('2026-12-09T08:00:00.000Z'));
    expect(graded).not.toBeNull();
    expect(graded?.card.state).toBe('learning');
    expect(graded?.card.dueAt).not.toBeNull();
    expect(graded?.review.rating).toBe(3);
    expect(graded?.review.stateBefore).toBe('new');

    const stored = await store.getCard(card.id);
    expect(stored?.state).toBe('learning');
    expect(await store.getReviews(card.id)).toHaveLength(1);

    const last = (await store.getOutbox()).at(-1);
    expect(last?.type).toBe('review.record');
    expect(last?.payload).toMatchObject({ cardId: card.id, rating: 3 });
    store.close();
  });

  it('tombstones a deck and its live cards with one delete intent', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });
    await store.createCard(deck.id, { front: 'سؤال', back: 'جواب' });
    await store.createCard(deck.id, { front: 'آخر', back: 'جواب' });

    await store.deleteDeck(deck.id);

    expect(await store.getDecks()).toHaveLength(0);
    expect(await store.getCards(deck.id)).toHaveLength(0);
    const last = (await store.getOutbox()).at(-1);
    expect(last?.type).toBe('deck.delete');
    expect(last?.payload).toMatchObject({ clientId: deck.id });
    store.close();
  });

  it('applies a server page last-write-wins and advances the cursor', async () => {
    const store = await open(userIdentity('u-1'));
    const deck = serverDeck({ id: '11111111-1111-7111-8111-111111111111' });
    const card = serverCard({ id: '22222222-2222-7222-8222-222222222222', deckId: deck.id });

    await store.applySyncSnapshot({
      decks: [deck],
      cards: [card],
      cursor: '2026-12-09T10:00:00.000Z',
      hasMore: false,
    });

    expect((await store.getDecks())[0]?.title).toBe('من الخادم');
    expect((await store.getCards(deck.id))[0]?.id).toBe(card.id);
    expect(await store.getSyncCursor()).toBe('2026-12-09T10:00:00.000Z');

    // An older server copy does not overwrite the newer local one.
    const local = await store.createCard(deck.id, { front: 'محلّية', back: 'جواب' });
    await store.applySyncSnapshot({
      decks: [],
      cards: [{ ...card, clientId: local.id, id: local.id, front: 'قديمة' }],
      cursor: '2026-12-09T11:00:00.000Z',
      hasMore: false,
    });
    expect((await store.getCard(local.id))?.front).toBe('محلّية');
    store.close();
  });

  it('holds a pending row back and still advances the cursor to the page it sent', async () => {
    // The queued write wins locally, but the cursor tracks the server's page,
    // not the merge's outcome (#2359): the flush stamps the row past this
    // position, so the next pull delivers the server's copy and the merge
    // settles it. Withholding the cursor pinned every later pull to the whole
    // snapshot instead.
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });
    const card = await store.createCard(deck.id, { front: 'بانتظار', back: 'جواب' });

    await store.applySyncSnapshot({
      decks: [],
      cards: [serverCard({ id: card.id, deckId: deck.id, front: 'نسخة الخادم' })],
      cursor: '2026-12-09T10:00:00.000Z',
      hasMore: false,
    });

    expect((await store.getCard(card.id))?.front).toBe('بانتظار');
    expect(await store.getSyncCursor()).toBe('2026-12-09T10:00:00.000Z');
    store.close();
  });

  it('claims a guest deck and its intents into the account and empties the guest', async () => {
    const guest = await open();
    const deck = await guest.createDeck({ title: 'من الزَّائر' });
    const card = await guest.createCard(deck.id, { front: 'سؤال', back: 'جواب' });

    const account = await open(userIdentity('u-1'));
    await account.claimFrom(guest);

    expect((await account.getDecks()).map((entry) => entry.id)).toEqual([deck.id]);
    expect((await account.getCards(deck.id)).map((entry) => entry.id)).toEqual([card.id]);
    expect((await account.getOutbox()).map((entry) => entry.type)).toEqual([
      'deck.create',
      'card.create',
    ]);
    expect(await guest.getLocalData()).toEqual({ decks: [], cards: [], reviews: [] });
    account.close();
    guest.close();
  });

  it('skips a guest card the account already has in a deck of the same title', async () => {
    const account = await open(userIdentity('u-1'));
    const accountDeck = await account.createDeck({ title: 'الحفظ' });
    await account.createCard(accountDeck.id, { front: 'سؤال', back: 'جواب' });

    const guest = await open();
    const guestDeck = await guest.createDeck({ title: 'الحفظ' });
    const duplicate = await guest.createCard(guestDeck.id, { front: 'سؤال', back: 'جواب' });

    await account.claimFrom(guest);

    expect(await account.getDecks()).toHaveLength(2);
    const accountCards = await account.getCards(accountDeck.id);
    expect(accountCards).toHaveLength(1);
    expect(accountCards[0]?.id).not.toBe(duplicate.id);
    expect(
      (await account.getOutbox()).filter((entry) => entry.type === 'card.create')
    ).toHaveLength(1);
    account.close();
    guest.close();
  });

  it('caps a visitor at one deck and five cards', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'الحفظ' });

    await expect(store.createDeck({ title: 'ثانية' })).rejects.toBeInstanceOf(PlanCapReachedError);

    for (let index = 0; index < 5; index += 1) {
      await store.createCard(deck.id, { front: `سؤال ${index}`, back: 'جواب' });
    }
    await expect(store.createCard(deck.id, { front: 'سادس', back: 'جواب' })).rejects.toBeInstanceOf(
      PlanCapReachedError
    );
    store.close();
  });

  it('imports a shared deck and its cards into a visitor store', async () => {
    const store = await open();
    const deck = await store.importSharedDeck({
      title: 'مشتركة',
      description: 'وصف',
      cards: [
        { kind: 'basic', front: 'سؤال أوّل', back: 'جواب' },
        { kind: 'cloze', front: '{{c1::دمشق}} عاصمة', back: '' },
      ],
    });

    const cards = await store.getCards(deck.id);
    expect(cards).toHaveLength(2);
    expect(cards[0]?.front).toBe('سؤال أوّل');
    expect(cards[0]?.state).toBe('new');
    expect((await store.getOutbox()).map((entry) => entry.type)).toEqual([
      'deck.create',
      'card.create',
      'card.create',
    ]);
    store.close();
  });

  it('lets a shared deck land exactly on the visitor ceiling', async () => {
    const store = await open();
    const deck = await store.importSharedDeck({
      title: 'خمس',
      description: '',
      cards: Array.from({ length: 5 }, (_, index) => ({
        kind: 'basic' as const,
        front: `سؤال ${index}`,
        back: 'جواب',
      })),
    });

    expect(await store.getCards(deck.id)).toHaveLength(5);
    store.close();
  });

  it('refuses a shared deck past the visitor ceiling and writes nothing', async () => {
    const store = await open();
    const deck = await store.createDeck({ title: 'لدي' });
    await store.createCard(deck.id, { front: 'موجودة', back: 'جواب' });

    await expect(
      store.importSharedDeck({
        title: 'كبيرة',
        description: '',
        cards: Array.from({ length: 5 }, (_, index) => ({
          kind: 'basic' as const,
          front: `سؤال ${index}`,
          back: 'جواب',
        })),
      })
    ).rejects.toBeInstanceOf(PlanCapReachedError);

    expect(await store.getDecks()).toHaveLength(1);
    expect(await store.getCards(deck.id)).toHaveLength(1);
    expect(await store.getOutbox()).toHaveLength(2);
    store.close();
  });
});
