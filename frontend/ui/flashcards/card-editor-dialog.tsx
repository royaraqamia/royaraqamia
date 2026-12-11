'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import {
  CARD_TEXT_MAX,
  hasClozeMarker,
  type Flashcard,
  type FlashcardKind,
} from '@/shared/contracts/flashcards';
import { cardDraftKey } from '@/frontend/api/drafts/local-store';
import { useComposerRecordDraft } from '@/frontend/state/use-composer-draft';
import { Label } from '@/frontend/ui/primitives/label';
import { RichTextEditor } from '@/frontend/ui/notes/rich-editor';
import { ComposerSheet } from '@/frontend/ui/shared/composer-sheet';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { cn } from '@/frontend/shared/cn';
import { DraftActionsMenu } from '@/frontend/ui/shared/draft-actions-menu';
import { ComposerCounter, EditorSkeleton } from './composer-parts';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface CardEditorDialogProps {
  open: boolean;
  /** The card being edited; absent means a new one. */
  card?: Flashcard | null;
  /** The deck the card belongs to; a new card's draft is scoped to it. */
  deckId: string;
  deckTitle: string;
  onClose: () => void;
  onSubmit: (input: { kind: FlashcardKind; front: string; back: string }) => Promise<void>;
}

interface CardDraft {
  kind: FlashcardKind;
  front: string;
  back: string;
}

/** The card's two kinds and two sides, in one sheet. */
export function CardEditorDialog({
  open,
  card,
  deckId,
  deckTitle,
  onClose,
  onSubmit,
}: CardEditorDialogProps) {
  // One mount per card composer: switching to another card is a different
  // draft, and a stored one must be read before an uncontrolled editor mounts.
  const scopeKey = cardDraftKey(card?.id ?? null, deckId);

  return (
    <CardEditorSheet
      key={scopeKey}
      open={open}
      card={card}
      deckId={deckId}
      deckTitle={deckTitle}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

function CardEditorSheet({
  open,
  card,
  deckId,
  deckTitle,
  onClose,
  onSubmit,
}: CardEditorDialogProps) {
  const initial = useMemo<CardDraft>(
    () => ({ kind: card?.kind ?? 'basic', front: card?.front ?? '', back: card?.back ?? '' }),
    [card]
  );
  const draft = useComposerRecordDraft<CardDraft>(cardDraftKey(card?.id ?? null, deckId), initial, {
    isEmpty: (value) => value.front.trim() === '' && value.back.trim() === '',
  });

  const [pending, setPending] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const wasOpen = useRef(false);

  // An edit that saved before re-opens on the row it just saved, not on the
  // values it had when the page first mounted.
  useEffect(() => {
    if (open && !wasOpen.current) draft.reseed();
    wasOpen.current = open;
  }, [open, draft]);

  const value = draft.value;
  const update = (patch: Partial<CardDraft>) => draft.setValue({ ...value, ...patch });

  const submit = () => {
    if (value.front.trim() === '') {
      toast.error(C.frontRequired);
      return;
    }
    if (value.kind === 'cloze' && !hasClozeMarker(value.front)) {
      toast.error(C.clozeNeedsMarker);
      return;
    }

    setPending(true);
    void onSubmit({ kind: value.kind, front: value.front, back: value.back })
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
        title={card ? C.editCard : C.addCard}
        dataVisual="flashcards-card-composer"
        headerAction={
          draft.hasDraft ? (
            <DraftActionsMenu
              label={C.cardActions}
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
        primary={{ label: C.saveCard, onClick: submit, isLoading: pending }}
      >
        {deckTitle !== '' && (
          <p className="-mt-2 text-center text-sm text-muted-foreground">{deckTitle}</p>
        )}

        <div
          role="group"
          aria-label={C.cardKindBasic}
          className="grid grid-cols-2 gap-1 rounded-2xl border border-border/60 bg-muted/40 p-1"
        >
          {(['basic', 'cloze'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={value.kind === option}
              onClick={() => update({ kind: option })}
              className={cn(
                'h-10 cursor-pointer rounded-xl text-sm font-bold transition-safe',
                value.kind === option
                  ? 'bg-background text-foreground shadow-sm ring-1 ring-border/70'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option === 'basic' ? C.cardKindBasic : C.cardKindCloze}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="flashcards-card-front">{C.cardFrontLabel}</Label>
          {draft.hydrated ? (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-input/80 bg-background/80">
              <RichTextEditor
                initialMarkdown={value.front}
                onChange={(markdown) => update({ front: markdown })}
                id="flashcards-card-front"
                ariaLabel={C.cardFrontLabel}
                placeholder={C.cardFrontPlaceholder}
                surfaceClassName="min-h-32"
                cloze={value.kind === 'cloze'}
              />
            </div>
          ) : (
            <EditorSkeleton />
          )}
          {value.kind === 'cloze' && (
            <p className="text-xs leading-relaxed text-muted-foreground">{C.cardClozeHint}</p>
          )}
          <ComposerCounter count={value.front.length} max={CARD_TEXT_MAX} />
        </div>

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="flashcards-card-back">{C.cardBackLabel}</Label>
          {draft.hydrated ? (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-input/80 bg-background/80">
              <RichTextEditor
                initialMarkdown={value.back}
                onChange={(markdown) => update({ back: markdown })}
                id="flashcards-card-back"
                ariaLabel={C.cardBackLabel}
                placeholder={C.cardBackPlaceholder}
                surfaceClassName="min-h-28"
              />
            </div>
          ) : (
            <EditorSkeleton />
          )}
          <ComposerCounter count={value.back.length} max={CARD_TEXT_MAX} />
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
