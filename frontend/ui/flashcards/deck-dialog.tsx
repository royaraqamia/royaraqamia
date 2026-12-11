'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  DECK_DESCRIPTION_MAX,
  DECK_TITLE_MAX,
  type FlashcardDeck,
} from '@/shared/contracts/flashcards';
import { deckDraftKey } from '@/frontend/api/drafts/local-store';
import { useComposerRecordDraft } from '@/frontend/state/use-composer-draft';
import { Button } from '@/frontend/ui/primitives/button';
import { Input } from '@/frontend/ui/primitives/input';
import { Label } from '@/frontend/ui/primitives/label';
import { RichTextEditor } from '@/frontend/ui/notes/rich-editor';
import { ComposerSheet } from '@/frontend/ui/shared/composer-sheet';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { DraftActionsMenu } from '@/frontend/ui/shared/draft-actions-menu';
import { ComposerCounter, EditorSkeleton } from './composer-parts';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface DeckDialogProps {
  open: boolean;
  /** The deck being edited; absent means a new one. */
  deck?: FlashcardDeck | null;
  onClose: () => void;
  onSubmit: (input: { title: string; description: string }) => Promise<void>;
  /** A new deck's second door: a package that becomes a deck. */
  onImport?: () => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}

interface DeckDraft {
  title: string;
  description: string;
}

/** One dialog for the two deck actions: a new deck, or an edit of the open one. */
export function DeckDialog({
  open,
  deck,
  onClose,
  onSubmit,
  onImport,
  returnFocusTo,
}: DeckDialogProps) {
  const scopeKey = deckDraftKey(deck?.id ?? null);

  return (
    <DeckSheet
      key={scopeKey}
      open={open}
      deck={deck}
      onClose={onClose}
      onSubmit={onSubmit}
      onImport={onImport}
      returnFocusTo={returnFocusTo}
    />
  );
}

function DeckSheet({ open, deck, onClose, onSubmit, onImport, returnFocusTo }: DeckDialogProps) {
  const initial = useMemo<DeckDraft>(
    () => ({ title: deck?.title ?? '', description: deck?.description ?? '' }),
    [deck]
  );
  const draft = useComposerRecordDraft<DeckDraft>(deckDraftKey(deck?.id ?? null), initial, {
    isEmpty: (value) => value.title.trim() === '' && value.description.trim() === '',
  });

  const [pending, setPending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) draft.reseed();
    wasOpen.current = open;
  }, [open, draft]);

  const submit = () => {
    const trimmed = draft.value.title.trim();
    if (trimmed === '') {
      toast.error(C.titleRequired);
      return;
    }

    setPending(true);
    void onSubmit({ title: trimmed, description: draft.value.description.trim() })
      .then(async () => {
        await draft.clear();
        onClose();
      })
      .catch(() => {
        // The page names the failure; the draft stays here so it is not lost.
      })
      .finally(() => setPending(false));
  };

  const discard = async () => {
    await draft.clear();
    setConfirmDiscard(false);
    onClose();
  };

  return (
    <>
      <ComposerSheet
        open={open}
        onClose={onClose}
        busy={pending}
        title={deck ? C.editDeck : C.newDeck}
        returnFocusTo={returnFocusTo}
        dataVisual="flashcards-deck-composer"
        headerAction={
          draft.hasDraft ? (
            <DraftActionsMenu
              label={C.deckActions}
              itemLabel={C.discardDraft}
              onDiscard={() => setConfirmDiscard(true)}
            />
          ) : undefined
        }
        status={
          draft.hasDraft ? (
            <p data-slot="composer-status" className="text-end text-[11px] text-muted-foreground">
              {C.draftSaved}
            </p>
          ) : undefined
        }
        secondary={
          !deck && onImport ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onImport}
              className="w-full sm:w-auto rounded-xl px-4 h-13 sm:h-14 text-[14px]"
            >
              {C.importDeck}
            </Button>
          ) : undefined
        }
        primary={{ label: C.saveDeck, onClick: submit, isLoading: pending }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="flashcards-deck-title">{C.deckTitleLabel}</Label>
          <Input
            id="flashcards-deck-title"
            value={draft.value.title}
            maxLength={DECK_TITLE_MAX}
            onChange={(event) => draft.setValue({ ...draft.value, title: event.target.value })}
            placeholder={C.deckTitlePlaceholder}
            autoFocus
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="flashcards-deck-description">{C.deckDescriptionLabel}</Label>
          {draft.hydrated ? (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-input/80 bg-background/80">
              <RichTextEditor
                initialMarkdown={draft.value.description}
                onChange={(markdown) => draft.setValue({ ...draft.value, description: markdown })}
                id="flashcards-deck-description"
                ariaLabel={C.deckDescriptionLabel}
                placeholder={C.deckDescriptionPlaceholder}
                surfaceClassName="min-h-24"
              />
            </div>
          ) : (
            <EditorSkeleton className="min-h-24 animate-pulse rounded-xl bg-muted/20" />
          )}
          <ComposerCounter count={draft.value.description.length} max={DECK_DESCRIPTION_MAX} />
        </div>
      </ComposerSheet>

      <ConfirmDialog
        open={confirmDiscard}
        title={C.discardDraftTitle}
        message={C.discardDraftBody}
        confirmLabel={C.discardDraft}
        cancelLabel={C.cancel}
        icon={Trash2}
        onConfirm={() => void discard()}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
}
