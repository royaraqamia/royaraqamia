'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { hasClozeMarker, type Flashcard, type FlashcardKind } from '@/shared/contracts/flashcards';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/frontend/ui/primitives/dialog';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { Label } from '@/frontend/ui/primitives/label';
import { Textarea } from '@/frontend/ui/primitives/textarea';
import { cn } from '@/frontend/shared/cn';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface CardEditorDialogProps {
  open: boolean;
  /** The card being edited; absent means a new one. */
  card?: Flashcard | null;
  deckTitle: string;
  onClose: () => void;
  onSubmit: (input: { kind: FlashcardKind; front: string; back: string }) => Promise<void>;
}

/** The card's two kinds and two sides, in one sheet. */
export function CardEditorDialog({
  open,
  card,
  deckTitle,
  onClose,
  onSubmit,
}: CardEditorDialogProps) {
  const [kind, setKind] = useState<FlashcardKind>('basic');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(card?.kind ?? 'basic');
    setFront(card?.front ?? '');
    setBack(card?.back ?? '');
    setPending(false);
  }, [open, card]);

  const submit = () => {
    if (front.trim() === '') {
      toast.error(C.frontRequired);
      return;
    }
    if (kind === 'cloze' && !hasClozeMarker(front)) {
      toast.error(C.clozeNeedsMarker);
      return;
    }

    setPending(true);
    void onSubmit({ kind, front, back })
      .then(() => onClose())
      .catch(() => {
        // The page names the failure; the draft stays here so it is not lost.
      })
      .finally(() => setPending(false));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent phone="sheet" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="text-center">{card ? C.editCard : C.addCard}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {deckTitle !== '' && (
            <p className="text-center text-sm text-muted-foreground">{deckTitle}</p>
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
                aria-pressed={kind === option}
                onClick={() => setKind(option)}
                className={cn(
                  'h-10 cursor-pointer rounded-xl text-sm font-bold transition-safe',
                  kind === option
                    ? 'bg-background text-foreground shadow-sm ring-1 ring-border/70'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {option === 'basic' ? C.cardKindBasic : C.cardKindCloze}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="flashcards-card-front">{C.cardFrontLabel}</Label>
            <Textarea
              id="flashcards-card-front"
              value={front}
              maxLength={10000}
              rows={4}
              onChange={(event) => setFront(event.target.value)}
              placeholder={C.cardFrontPlaceholder}
              autoFocus
            />
            {kind === 'cloze' && (
              <p className="text-xs leading-relaxed text-muted-foreground">{C.cardClozeHint}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="flashcards-card-back">{C.cardBackLabel}</Label>
            <Textarea
              id="flashcards-card-back"
              value={back}
              maxLength={10000}
              rows={3}
              onChange={(event) => setBack(event.target.value)}
              placeholder={C.cardBackPlaceholder}
            />
          </div>
        </div>

        <DialogActions onCancel={onClose}>
          <HeroCtaButton
            type="button"
            isLoading={pending}
            onClick={submit}
            className="w-full sm:w-auto"
          >
            {C.saveCard}
          </HeroCtaButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
