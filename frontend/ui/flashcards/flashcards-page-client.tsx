'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';

import { APKG_MAX_BYTES } from '@/shared/contracts/flashcards-constants';
import { importFlashcards } from '@/frontend/api/flashcards';
import { uuidv7 } from '@/frontend/shared/local-store/uuid';
import { useFlashcards } from '@/frontend/state/flashcards/use-flashcards';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { whenGuardDropped } from '@/frontend/ui/primitives/overlay-back';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { FabButton } from '@/frontend/ui/shared/fab-button';
import { SyncStatusPill } from '@/frontend/ui/shared/sync-status-pill';
import { DeckDialog } from './deck-dialog';
import { DeckList, type DeckCounts } from './deck-list';
import { flashcardsNewDeckScope, flashcardsScreenScope } from './flashcards-screen-scope';
import { rememberImportReport } from './import-report';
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

/**
 * The deck list: the product's first screen, and the one the door's tab draws.
 *
 * A deck is a page of its own (`/cards/[deckId]`), so this screen only lists
 * them, opens one, or starts a new one — by writing it, or by importing an
 * Anki package, which is the same act with a file as the source.
 */
export function FlashcardsPageClient() {
  const router = useRouter();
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

  const [counts, setCounts] = useState<DeckCounts>({});
  const [deckDialogOpen, setDeckDialogOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  /** The deck the composer just wrote, opened once the sheet's guard is gone. */
  const createdDeckId = useRef<string | null>(null);
  useScreenScope(flashcardsScreenScope());
  useScreenScope(flashcardsNewDeckScope(deckDialogOpen));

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
        createdDeckId.current = deck.id;
      } catch (error) {
        showActionError(error, C.saveFailed);
        throw error;
      }
    },
    [store]
  );

  // A push while the composer's overlay guard is still dropping is a push the
  // guard's history pop cancels (overlay-back.ts). The sheet closes first, then
  // the deck opens once that entry is gone.
  useEffect(() => {
    if (deckDialogOpen) return;
    const id = createdDeckId.current;
    if (!id) return;
    createdDeckId.current = null;
    void whenGuardDropped().then(() => router.push(`/cards/${id}`));
  }, [deckDialogOpen, router]);

  // The import is the one action that is not a Local Store write (ADR-0259):
  // the package is read and written on the server in one transaction, because a
  // thousand cards replayed from the Outbox would be a thousand requests. The
  // pull is what brings its rows onto this device, and the deck then opens as
  // any other deck does.
  const handleImportFile = useCallback(
    async (file: File) => {
      if (file.size > APKG_MAX_BYTES) {
        toast.error(C.importTooLarge);
        return;
      }

      setImporting(true);
      const pendingToast = toast.loading(C.importRunning);
      try {
        const report = await importFlashcards(file, uuidv7());
        await pull();
        toast.dismiss(pendingToast);
        rememberImportReport(report);
        router.push(`/cards/${report.deckId}`);
      } catch (error) {
        toast.dismiss(pendingToast);
        showActionError(error, C.importFailed);
      } finally {
        setImporting(false);
      }
    },
    [pull, router]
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
    // The package becomes a deck of its own; the composer that offered it has
    // done its job.
    setDeckDialogOpen(false);
    fileInput.current?.click();
  }, [isSignedIn]);

  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6"
      data-flashcards-ready={ready ? 'true' : 'false'}
    >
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
        </div>

        <div className="flex flex-col items-center gap-3">
          <SectionTitle as="h1" dataVisual="flashcards-title" className="text-balance">
            <SectionTitleHighlight>{C.title}</SectionTitleHighlight>
          </SectionTitle>
        </div>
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

      {!painted ? (
        <FlashcardsSkeleton />
      ) : (
        <DeckList
          decks={decks}
          counts={counts}
          onOpen={(id) => router.push(`/cards/${id}`)}
          onCreate={() => setDeckDialogOpen(true)}
          onImport={startImport}
          importing={importing}
        />
      )}

      {ready && store && (
        <FabButton
          ref={fabRef}
          id="btn-flashcards-create"
          label={C.newDeck}
          onClick={() => setDeckDialogOpen(true)}
        >
          <Plus className="size-6" aria-hidden="true" />
        </FabButton>
      )}

      <DeckDialog
        open={deckDialogOpen}
        deck={null}
        onClose={() => setDeckDialogOpen(false)}
        onSubmit={handleCreateDeck}
        onImport={startImport}
        returnFocusTo={fabRef}
      />
    </div>
  );
}
