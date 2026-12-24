'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Download, MoreHorizontal, Pencil, Play, Plus, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  type Flashcard,
  type FlashcardDeck,
  type FlashcardImportReport,
  type FlashcardKind,
} from '@/shared/contracts/flashcards';
import { stripMarkdown } from '@/shared/reading-time';
import { FlashcardStoreRejected } from '@/frontend/api/flashcards/local-store';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { whenGuardDropped } from '@/frontend/ui/primitives/overlay-back';
import { Button } from '@/frontend/ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/frontend/ui/primitives/dropdown-menu';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { FabButton } from '@/frontend/ui/shared/fab-button';
import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import { SyncStatusPill } from '@/frontend/ui/shared/sync-status-pill';
import { clozePrompt } from './cloze';
import {
  flashcardsCardEditScope,
  flashcardsDeckEditScope,
  flashcardsDeckPageScope,
  flashcardsShareScope,
} from './flashcards-screen-scope';
import { ImportReport, takeImportReport } from './import-report';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

/**
 * The Markdown renderer is in the document for one optional line: the deck's
 * description. The card rows beside it render `stripMarkdown`, so a reader who
 * keeps descriptions empty never needs remark, micromark or ReactMarkdown —
 * they arrive only when this page draws one (#2390).
 */
const CardText = dynamic(
  tolerateChunkFailure('card text', () =>
    import('./card-text').then((module) => ({ default: module.CardText }))
  ),
  { ssr: false }
);

/**
 * The three dialogues are taps, not first paint. Their chunks and the rich-text
 * editor behind the deck composer belong to the writer who opens them, so each
 * mounts only when its control is raised (#2390).
 */
const CardEditorDialog = dynamic(
  tolerateChunkFailure('card editor', () =>
    import('./card-editor-dialog').then((module) => ({ default: module.CardEditorDialog }))
  ),
  { ssr: false }
);

const DeckDialog = dynamic(
  tolerateChunkFailure('deck composer', () =>
    import('./deck-dialog').then((module) => ({ default: module.DeckDialog }))
  ),
  { ssr: false }
);

const ShareDeckDialog = dynamic(
  tolerateChunkFailure('share deck', () =>
    import('./share-deck-dialog').then((module) => ({ default: module.ShareDeckDialog }))
  ),
  { ssr: false }
);

/** The state a card is in, in the deck's words. */
function stateLabel(card: Flashcard): string {
  switch (card.state) {
    case 'new':
      return C.stateNew;
    case 'learning':
      return C.stateLearning;
    case 'review':
      return C.stateReview;
    case 'relearning':
      return C.stateRelearning;
  }
}

function showStoreError(error: unknown, fallback: string): void {
  if (error instanceof FlashcardStoreRejected) {
    toast.error(error.reason === 'cloze-marker' ? C.clozeNeedsMarker : fallback);
    return;
  }
  showActionError(error, fallback);
}

/**
 * One deck, as a page of its own: its cards, its actions and the way into a
 * review session. It wears the secondary chrome (the floating back control in
 * the root layout), so there is no back control of its own here.
 */
export function DeckPageClient({ deckId }: { deckId: string }) {
  const router = useRouter();
  const {
    ready,
    online,
    isSignedIn,
    store,
    revision,
    syncing,
    pending,
    failed,
    lastError,
    lastFailedType,
    retry,
    refreshError,
    retryRefresh,
  } = useFlashcards();

  const [deck, setDeck] = useState<FlashcardDeck | null | undefined>(undefined);
  const [missing, setMissing] = useState(false);
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [counts, setCounts] = useState({ due: 0, new: 0 });
  const [deckDialogOpen, setDeckDialogOpen] = useState(false);
  const [cardDialog, setCardDialog] = useState<{ open: boolean; card: Flashcard | null }>({
    open: false,
    card: null,
  });
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'deck' | 'card';
    id: string;
    title: string;
  } | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [importReport, setImportReport] = useState<FlashcardImportReport | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  useScreenScope(flashcardsDeckPageScope(deckId));
  useScreenScope(flashcardsDeckEditScope(deckDialogOpen, deck?.id ?? null));
  useScreenScope(flashcardsCardEditScope(cardDialog.open, cardDialog.card?.id ?? null));
  useScreenScope(flashcardsShareScope(shareOpen, deck?.id ?? null));

  // An import lands on the deck it created, with the report it wrote carried
  // across the one navigation. The ref keeps Strict Mode's second effect run
  // from consuming the report a second time.
  const reportRead = useRef(false);
  useEffect(() => {
    if (reportRead.current) return;
    reportRead.current = true;
    setImportReport(takeImportReport(deckId));
  }, [deckId]);

  // The deck is read by id, not from the list: a deck created a moment ago is
  // in the store before the next render's list snapshot knows about it.
  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void store
      .getDeck(deckId)
      .then((row) => {
        if (cancelled) return;
        const live = row && !row.deletedAt ? row : null;
        setDeck(live);
        setMissing(live === null);
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store, deckId, revision]);

  // A deck that was deleted (here or on another device) is not a screen.
  useEffect(() => {
    if (missing) router.replace('/cards');
  }, [missing, router]);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void Promise.all([store.getCards(deckId), store.getDueCards(deckId), store.getNewCards(deckId)])
      .then(([rows, due, fresh]) => {
        if (cancelled) return;
        setCards(rows);
        setCounts({ due: due.length, new: fresh.length });
      })
      .catch(() => {
        if (!cancelled) setCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, deckId, revision]);

  const handleCreateCard = useCallback(
    async (input: { kind: FlashcardKind; front: string; back: string }) => {
      if (!store) return;
      try {
        await store.createCard(deckId, input);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [deckId, store]
  );

  const handleUpdateCard = useCallback(
    async (card: Flashcard, input: { kind: FlashcardKind; front: string; back: string }) => {
      if (!store) return;
      try {
        await store.updateCard(card.id, input);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [store]
  );

  const handleUpdateDeck = useCallback(
    async (input: { title: string; description: string }) => {
      if (!store || !deck) return;
      try {
        await store.updateDeck(deck.id, input);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [deck, store]
  );

  const confirmDeleteNow = async () => {
    if (!store || !confirmDelete) return;
    setConfirmPending(true);
    try {
      if (confirmDelete.kind === 'deck') {
        await store.deleteDeck(confirmDelete.id);
        setConfirmDelete(null);
        // The confirm's guard entry must come off before the route changes.
        void whenGuardDropped().then(() => router.replace('/cards'));
      } else {
        await store.deleteCard(confirmDelete.id);
      }
      setConfirmDelete(null);
    } catch (error) {
      showStoreError(error, C.deleteFailed);
    } finally {
      setConfirmPending(false);
    }
  };

  // Sharing is a server-side snapshot, so it needs an account: a guest's deck
  // lives on the device and there is nothing under a token to hand out.
  const startShare = useCallback(() => {
    if (!isSignedIn) {
      toast.error(C.shareSignIn, {
        duration: 8000,
        action: {
          label: C.signIn,
          onClick: () => window.location.assign('/login'),
        },
      });
      return;
    }
    setShareOpen(true);
  }, [isSignedIn]);

  // The export runs on the device, for a guest and a member alike (ADR-0259):
  // the deck never leaves it, so there is no upload and no sign-in gate.
  const handleExport = useCallback(async () => {
    if (!store || !deck) return;
    setExporting(true);
    try {
      const rows = await store.getCards(deck.id);
      if (rows.length === 0) {
        toast.error(C.exportEmpty);
        return;
      }

      // The SQLite builder and the zip archiver are 9 KB gzip a reader who
      // never exports should not download; the writer arrives with the tap
      // (#2390).
      const { apkgFileName, buildApkg } = await import('@/shared/flashcards/apkg-writer');
      saveFile(buildApkg({ deck, cards: rows }), apkgFileName(deck.title));
      toast.success(C.exportDoneTitle.replace('{title}', deck.title), {
        description: C.exportDoneBody,
      });
    } catch (error) {
      showActionError(error, C.exportFailed);
    } finally {
      setExporting(false);
    }
  }, [deck, store]);

  if (!deck) {
    return (
      <div
        className="mx-auto h-96 w-full max-w-3xl animate-pulse rounded-3xl border border-border/40 bg-muted/30"
        aria-busy="true"
        aria-label="جاري فتح المجموعة"
      />
    );
  }

  const reviewable = counts.due + counts.new;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-8 sm:px-6">
      <header className="space-y-4">
        <div className="flex items-center justify-end gap-2">
          <SyncStatusPill
            status={{
              syncing,
              pending,
              failed,
              online,
              retry,
              lastError,
              lastFailedType,
              refreshError,
              retryRefresh,
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={C.deckActions}
                className="text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal className="size-5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={startShare}>
                <Share2 className="size-4" aria-hidden="true" />
                {C.shareDeck}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exporting} onSelect={() => void handleExport()}>
                <Download className="size-4" aria-hidden="true" />
                {C.exportDeck}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDeckDialogOpen(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                {C.editDeck}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setConfirmDelete({ kind: 'deck', id: deck.id, title: deck.title })}
              >
                <Trash2 className="size-4" aria-hidden="true" />
                {C.deleteDeckAction}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-col items-center gap-3">
          <SectionTitle
            as="h1"
            size="card"
            dataVisual="flashcards-deck-title"
            className="max-w-full text-balance break-words"
          >
            <SectionTitleHighlight>{deck.title}</SectionTitleHighlight>
          </SectionTitle>
          {deck.description !== '' && (
            <CardText
              markdown={deck.description}
              className="max-w-[60ch] text-center text-sm text-muted-foreground"
            />
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
              {counts.due} {C.dueBadge}
            </span>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
              {counts.new} {C.newBadge}
            </span>
            <span className="text-xs">
              {C.cardsCount.replace('{count}', String(cards?.length ?? 0))}
            </span>
          </div>
          <Button
            type="button"
            disabled={reviewable === 0 || cards === null}
            onClick={() => router.push(`/cards/${deckId}/review`)}
          >
            <Play className="size-4" aria-hidden="true" />
            {C.startReview}
          </Button>
        </div>
      </header>

      {importReport ? (
        <ImportReport report={importReport} onDismiss={() => setImportReport(null)} />
      ) : null}

      {cards === null ? (
        <div
          className="h-64 animate-pulse rounded-3xl border border-border/40 bg-muted/30"
          aria-busy="true"
        />
      ) : cards.length === 0 ? (
        <div className="flex min-h-[35vh] flex-col items-center justify-center gap-3 rounded-3xl border border-border/60 bg-card/60 p-8 text-center">
          <p className="text-base font-bold text-foreground">{C.deckEmptyTitle}</p>
          <p className="max-w-[32ch] text-sm leading-relaxed text-muted-foreground">
            {C.deckEmptyBody}
          </p>
          <Button type="button" onClick={() => setCardDialog({ open: true, card: null })}>
            <Plus className="size-4" aria-hidden="true" />
            {C.addCard}
          </Button>
        </div>
      ) : (
        <section className="space-y-4" data-visual="flashcards-deck">
          <ul role="list" className="space-y-2">
            {cards.map((card) => {
              const prompt = card.kind === 'cloze' ? clozePrompt(card.front) : card.front;
              const plainPrompt = stripMarkdown(prompt).trim() || prompt;
              const plainBack = stripMarkdown(card.back).trim();
              return (
                <li key={card.id} className="rounded-2xl border border-border/60 bg-card/60 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 whitespace-pre-wrap text-sm font-bold text-foreground">
                        {plainPrompt}
                      </p>
                      {plainBack !== '' && (
                        <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                          {plainBack}
                        </p>
                      )}
                      <p className="mt-2 text-[11px] text-muted-foreground/80">
                        {stateLabel(card)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setCardDialog({ open: true, card })}
                        aria-label={C.editCard}
                        className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted hover:text-foreground"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDelete({ kind: 'card', id: card.id, title: plainPrompt })
                        }
                        aria-label={C.deleteCardTitle}
                        className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {ready && store && (
        <FabButton
          ref={fabRef}
          id="btn-flashcards-create"
          label={C.addCard}
          onClick={() => setCardDialog({ open: true, card: null })}
        >
          <Plus className="size-6" aria-hidden="true" />
        </FabButton>
      )}

      {deckDialogOpen && (
        <DeckDialog
          open
          deck={deck}
          onClose={() => setDeckDialogOpen(false)}
          onSubmit={handleUpdateDeck}
          returnFocusTo={fabRef}
        />
      )}

      {cardDialog.open && (
        <CardEditorDialog
          open
          card={cardDialog.card}
          deckId={deck.id}
          deckTitle={deck.title}
          onClose={() => setCardDialog({ open: false, card: null })}
          onSubmit={(input) =>
            cardDialog.card ? handleUpdateCard(cardDialog.card, input) : handleCreateCard(input)
          }
        />
      )}

      {shareOpen && (
        <ShareDeckDialog
          open
          deck={deck}
          cardCount={cards?.length ?? 0}
          onClose={() => setShareOpen(false)}
        />
      )}

      <ConfirmDialog
        open={confirmDelete !== null}
        title={confirmDelete?.kind === 'deck' ? C.deleteDeckTitle : C.deleteCardTitle}
        message={confirmDelete?.kind === 'deck' ? C.deleteDeckBody : C.deleteCardBody}
        confirmLabel={C.delete}
        cancelLabel={C.cancel}
        isConfirming={confirmPending}
        onConfirm={() => void confirmDeleteNow()}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}

/**
 * Hands the browser a file to save.
 *
 * The bytes are copied into a fresh buffer first: a `Uint8Array` can be a view
 * on a larger allocation, and a Blob built from the view would save whatever
 * that allocation held.
 */
function saveFile(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The download starts after this handler returns; revoking now can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
