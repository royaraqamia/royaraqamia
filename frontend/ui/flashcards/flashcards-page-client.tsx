'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Download,
  Layers,
  MoreHorizontal,
  Play,
  Plus,
  Share2,
  Trash2,
  Pencil,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

import {
  APKG_MAX_BYTES,
  type Flashcard,
  type FlashcardDeck,
  type FlashcardImportReport,
  type FlashcardKind,
} from '@/shared/contracts/flashcards';
import { apkgFileName, buildApkg } from '@/shared/flashcards/apkg-writer';
import { importFlashcards } from '@/frontend/api/flashcards';
import { FlashcardStoreRejected } from '@/frontend/api/flashcards/local-store';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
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
import { SyncStatusPill } from '@/frontend/ui/shared/sync-status-pill';
import { CardEditorDialog } from './card-editor-dialog';
import { DeckDialog } from './deck-dialog';
import { DeckList, type DeckCounts } from './deck-list';
import { ImportReport } from './import-report';
import { ShareDeckDialog } from './share-deck-dialog';
import { ReviewSession } from './review-session';
import { clozePrompt } from './cloze';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

function FlashcardsSkeleton() {
  return (
    <div
      className="h-96 animate-pulse rounded-3xl border border-border/40 bg-muted/30"
      data-local-store-skeleton="true"
      aria-busy="true"
      aria-label="جاري فتح التَّخزين المحلِّي"
    />
  );
}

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

export function FlashcardsPageClient({ embedded = false }: { embedded?: boolean } = {}) {
  return (
    <Suspense fallback={<FlashcardsSkeleton />}>
      <FlashcardsContent embedded={embedded} />
    </Suspense>
  );
}

function FlashcardsContent({ embedded }: { embedded: boolean }) {
  const {
    ready,
    painted,
    online,
    isSignedIn,
    store,
    decks,
    revision,
    syncing,
    pending,
    failed,
    lastError,
    lastFailedType,
    retry,
    pull,
    refreshError,
    retryRefresh,
  } = useFlashcards();

  const searchParams = useSearchParams();
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [cardsFor, setCardsFor] = useState<string | null>(null);
  const [counts, setCounts] = useState<DeckCounts>({});
  const [deckDialog, setDeckDialog] = useState<{ open: boolean; deck: FlashcardDeck | null }>({
    open: false,
    deck: null,
  });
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
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [importReport, setImportReport] = useState<FlashcardImportReport | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const initialised = useRef(false);

  // The open deck is view state in the URL, read once on arrival: a reload or a
  // back step reopens the same deck, and the shell stays data-free.
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    const deck = searchParams.get('deck');
    setSelectedDeckId(deck);
    setReviewing(Boolean(deck) && searchParams.get('review') === '1');
  }, [searchParams]);

  const select = useCallback(
    (deckId: string | null, review = false) => {
      setSelectedDeckId(deckId);
      setReviewing(Boolean(deckId) && review);
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams();
      if (deckId) params.set('deck', deckId);
      if (deckId && review) params.set('review', '1');
      const qs = params.toString();
      const url = embedded ? `/?tab=/cards${qs ? `&${qs}` : ''}` : `/cards${qs ? `?${qs}` : ''}`;
      window.history.replaceState(window.history.state, '', url);
    },
    [embedded]
  );

  const selectedDeck = useMemo(
    () => (selectedDeckId ? (decks.find((deck) => deck.id === selectedDeckId) ?? null) : null),
    [decks, selectedDeckId]
  );

  // A deck that was deleted (here or on another device) is not a screen.
  useEffect(() => {
    if (!ready || !selectedDeckId || selectedDeck) return;
    select(null);
  }, [ready, selectedDeckId, selectedDeck, select]);

  useEffect(() => {
    if (!store || !selectedDeckId) {
      setCards([]);
      setCardsFor(null);
      return;
    }
    let cancelled = false;
    setCardsFor(null);
    void store
      .getCards(selectedDeckId)
      .then((rows) => {
        if (cancelled) return;
        setCards(rows);
        setCardsFor(selectedDeckId);
      })
      .catch(() => {
        if (!cancelled) setCardsFor(null);
      });
    return () => {
      cancelled = true;
    };
  }, [store, selectedDeckId, revision]);

  // The deck list's badges: what is due and what has never been graded. A card
  // in learning is neither, which is why the two reads are separate.
  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void Promise.all([store.getDueCards(), store.getNewCards()])
      .then(([due, fresh]) => {
        if (cancelled) return;
        const next: DeckCounts = {};
        for (const card of due) {
          next[card.deckId] = {
            due: (next[card.deckId]?.due ?? 0) + 1,
            new: next[card.deckId]?.new ?? 0,
          };
        }
        for (const card of fresh) {
          next[card.deckId] = {
            due: next[card.deckId]?.due ?? 0,
            new: (next[card.deckId]?.new ?? 0) + 1,
          };
        }
        setCounts(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [store, revision]);

  const handleCreateDeck = useCallback(
    async (input: { title: string; description: string }) => {
      if (!store) return;
      try {
        const deck = await store.createDeck(input);
        select(deck.id);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [select, store]
  );

  const handleUpdateDeck = useCallback(
    async (deck: FlashcardDeck, input: { title: string; description: string }) => {
      if (!store) return;
      try {
        await store.updateDeck(deck.id, input);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [store]
  );

  const handleCreateCard = useCallback(
    async (input: { kind: FlashcardKind; front: string; back: string }) => {
      if (!store || !selectedDeck) return;
      try {
        await store.createCard(selectedDeck.id, input);
      } catch (error) {
        showStoreError(error, C.saveFailed);
        throw error;
      }
    },
    [selectedDeck, store]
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

  const confirmDeleteNow = async () => {
    if (!store || !confirmDelete) return;
    setConfirmPending(true);
    try {
      if (confirmDelete.kind === 'deck') {
        await store.deleteDeck(confirmDelete.id);
        select(null);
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

  // The import is the one action that is not a Local Store write (ADR-0259):
  // the package is read and written on the server in one transaction, because
  // a thousand cards replayed from the Outbox would be a thousand requests. The
  // pull is what brings its rows onto this device.
  const handleImportFile = useCallback(
    async (file: File) => {
      if (file.size > APKG_MAX_BYTES) {
        toast.error(C.importTooLarge);
        return;
      }

      setImporting(true);
      try {
        const report = await importFlashcards(file, uuidv7());
        setImportReport(report);
        await pull();
        if (store && (await store.getDeck(report.deckId))) select(report.deckId);
      } catch (error) {
        showActionError(error, C.importFailed);
      } finally {
        setImporting(false);
      }
    },
    [pull, select, store]
  );

  const startImport = useCallback(() => {
    if (!isSignedIn) {
      toast.error(C.importSignIn, {
        duration: 8000,
        action: {
          label: C.signIn,
          onClick: () => window.location.assign('/login'),
        },
      });
      return;
    }
    fileInput.current?.click();
  }, [isSignedIn]);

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
  // the deck never leaves it, so there is no upload and no sign-in gate. The
  // writer is the one in `apkg-writer.ts`; this only hands it the rows and saves
  // the file the browser gets back.
  const handleExport = useCallback(async () => {
    if (!store || !selectedDeck) return;
    setExporting(true);
    try {
      const rows = await store.getCards(selectedDeck.id);
      if (rows.length === 0) {
        toast.error(C.exportEmpty);
        return;
      }

      saveFile(buildApkg({ deck: selectedDeck, cards: rows }), apkgFileName(selectedDeck.title));
      toast.success(C.exportDoneTitle.replace('{title}', selectedDeck.title), {
        description: C.exportDoneBody,
      });
    } catch (error) {
      showActionError(error, C.exportFailed);
    } finally {
      setExporting(false);
    }
  }, [selectedDeck, store]);

  const deckCounts = selectedDeck ? (counts[selectedDeck.id] ?? { due: 0, new: 0 }) : null;
  const reviewable = deckCounts ? deckCounts.due + deckCounts.new : 0;
  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6"
      data-flashcards-ready={ready ? 'true' : 'false'}
    >
      <header className="space-y-4">
        {reviewing && selectedDeck ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h1 className="truncate text-xl font-black tracking-tight text-foreground">
                {selectedDeck.title}
              </h1>
              {selectedDeck.description !== '' && (
                <p className="text-sm text-muted-foreground">{selectedDeck.description}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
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
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {selectedDeck && (
                  <button
                    type="button"
                    onClick={() => select(null)}
                    aria-label={C.backToDecks}
                    className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ArrowLeft className="size-5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="flex min-w-0 items-center gap-2">
                {!selectedDeck && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={importing}
                    onClick={startImport}
                  >
                    {!importing && <Upload className="size-4" aria-hidden="true" />}
                    {importing ? C.importRunning : C.importDeck}
                  </Button>
                )}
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
                {selectedDeck && (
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
                      <DropdownMenuItem
                        onSelect={() => setDeckDialog({ open: true, deck: selectedDeck })}
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                        {C.editDeck}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() =>
                          setConfirmDelete({
                            kind: 'deck',
                            id: selectedDeck.id,
                            title: selectedDeck.title,
                          })
                        }
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        {C.deleteDeckAction}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>

            <div className="flex flex-col items-center gap-3">
              {selectedDeck ? (
                <>
                  <SectionTitle
                    as="h1"
                    size="card"
                    dataVisual="flashcards-deck-title"
                    className="max-w-full text-balance break-words"
                  >
                    <SectionTitleHighlight>{selectedDeck.title}</SectionTitleHighlight>
                  </SectionTitle>
                  {selectedDeck.description !== '' && (
                    <p className="line-clamp-2 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
                      {selectedDeck.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
                    <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                      {deckCounts?.due ?? 0} {C.dueBadge}
                    </span>
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
                      {deckCounts?.new ?? 0} {C.newBadge}
                    </span>
                    <span className="text-xs">
                      {C.cardsCount.replace('{count}', String(cards.length))}
                    </span>
                  </div>
                  <Button
                    type="button"
                    disabled={reviewable === 0}
                    onClick={() => select(selectedDeck.id, true)}
                  >
                    <Play className="size-4" aria-hidden="true" />
                    {C.startReview}
                  </Button>
                </>
              ) : (
                <SectionTitle as="h1" dataVisual="flashcards-title" className="text-balance">
                  <SectionTitleHighlight>{C.title}</SectionTitleHighlight>
                </SectionTitle>
              )}
            </div>
          </>
        )}
      </header>

      <input
        ref={fileInput}
        type="file"
        accept=".apkg,application/zip,application/octet-stream"
        className="hidden"
        aria-label={C.importPickHint}
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          // Clearing the value lets the same file be picked again after a refusal.
          event.target.value = '';
          if (file) void handleImportFile(file);
        }}
      />

      {importReport ? (
        <ImportReport report={importReport} onDismiss={() => setImportReport(null)} />
      ) : null}

      {!painted ? (
        <FlashcardsSkeleton />
      ) : reviewing && selectedDeck ? (
        cardsFor === selectedDeck.id && store ? (
          <ReviewSession
            deck={selectedDeck}
            cards={cards}
            store={store}
            onExit={() => select(selectedDeck.id)}
          />
        ) : (
          <FlashcardsSkeleton />
        )
      ) : selectedDeck ? (
        <section className="space-y-4" data-visual="flashcards-deck">
          {cards.length === 0 ? (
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
            <ul role="list" className="space-y-2">
              {cards.map((card) => {
                const prompt = card.kind === 'cloze' ? clozePrompt(card.front) : card.front;
                return (
                  <li key={card.id} className="rounded-2xl border border-border/60 bg-card/60 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 whitespace-pre-wrap text-sm font-bold text-foreground">
                          {prompt}
                        </p>
                        {card.back !== '' && (
                          <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                            {card.back}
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
                            setConfirmDelete({ kind: 'card', id: card.id, title: prompt })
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
          )}
        </section>
      ) : (
        <DeckList
          decks={decks}
          counts={counts}
          onOpen={(id) => select(id)}
          onCreate={() => setDeckDialog({ open: true, deck: null })}
        />
      )}

      {ready && store && !reviewing && (
        <FabButton
          id="btn-flashcards-create"
          label={selectedDeck ? C.addCard : C.newDeck}
          onClick={() =>
            selectedDeck
              ? setCardDialog({ open: true, card: null })
              : setDeckDialog({ open: true, deck: null })
          }
        >
          {selectedDeck ? (
            <Plus className="size-6" aria-hidden="true" />
          ) : (
            <Layers className="size-6" aria-hidden="true" />
          )}
        </FabButton>
      )}

      <DeckDialog
        open={deckDialog.open}
        deck={deckDialog.deck}
        onClose={() => setDeckDialog({ open: false, deck: null })}
        onSubmit={(input) =>
          deckDialog.deck ? handleUpdateDeck(deckDialog.deck, input) : handleCreateDeck(input)
        }
      />

      <CardEditorDialog
        open={cardDialog.open}
        card={cardDialog.card}
        deckTitle={selectedDeck?.title ?? ''}
        onClose={() => setCardDialog({ open: false, card: null })}
        onSubmit={(input) =>
          cardDialog.card ? handleUpdateCard(cardDialog.card, input) : handleCreateCard(input)
        }
      />

      {selectedDeck && (
        <ShareDeckDialog
          open={shareOpen}
          deck={selectedDeck}
          cardCount={cardsFor === selectedDeck.id ? cards.length : 0}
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
