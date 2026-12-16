import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  fetchDeckShare: vi.fn(),
  shareDeck: vi.fn(),
  unshareDeck: vi.fn(),
}));

vi.mock('@/frontend/api/flashcards', () => ({
  fetchDeckShare: mocks.fetchDeckShare,
  shareDeck: mocks.shareDeck,
  unshareDeck: mocks.unshareDeck,
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { CardEditorDialog } from '../card-editor-dialog';
import { DeckDialog } from '../deck-dialog';
import { ShareDeckDialog } from '../share-deck-dialog';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchDeckShare.mockResolvedValue(null);
});

afterEach(cleanup);

const deck = {
  id: 'deck-1',
  clientId: 'client-1',
  title: 'مجموعة',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
};

describe('flashcard composer dialogs', () => {
  it('closes the card editor from its close control', () => {
    const onClose = vi.fn();
    render(
      <CardEditorDialog
        open
        card={null}
        deckId={deck.id}
        deckTitle={deck.title}
        onClose={onClose}
        onSubmit={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the card editor on Escape, the same answer the back press gives', () => {
    const onClose = vi.fn();
    render(
      <CardEditorDialog
        open
        card={null}
        deckId={deck.id}
        deckTitle={deck.title}
        onClose={onClose}
        onSubmit={vi.fn()}
      />
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the deck composer from its close control', () => {
    const onClose = vi.fn();
    render(<DeckDialog open deck={null} onClose={onClose} onSubmit={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the share dialog once the link has loaded', async () => {
    const onClose = vi.fn();
    render(<ShareDeckDialog open deck={deck} cardCount={2} onClose={onClose} />);

    await waitFor(() => expect(mocks.fetchDeckShare).toHaveBeenCalledWith(deck.id));
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('writes the share link against the canonical site origin, not the bundle host', async () => {
    mocks.fetchDeckShare.mockResolvedValue({ token: 'share-token' });
    render(<ShareDeckDialog open deck={deck} cardCount={2} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(
        (document.getElementById('flashcards-share-link') as HTMLInputElement | null)?.value
      ).toBe(`${getCanonicalOrigin()}/cards/shared/share-token`)
    );
  });
});
