'use client';

import { useEffect, useState, type RefObject } from 'react';
import { toast } from 'sonner';

import type { FlashcardDeck } from '@/shared/contracts/flashcards';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { Input } from '@/frontend/ui/primitives/input';
import { Label } from '@/frontend/ui/primitives/label';
import { Textarea } from '@/frontend/ui/primitives/textarea';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface DeckDialogProps {
  open: boolean;
  /** The deck being edited; absent means a new one. */
  deck?: FlashcardDeck | null;
  onClose: () => void;
  onSubmit: (input: { title: string; description: string }) => Promise<void>;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}

/** One dialog for the two deck actions: a new deck, or an edit of the open one. */
export function DeckDialog({ open, deck, onClose, onSubmit, returnFocusTo }: DeckDialogProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(deck?.title ?? '');
    setDescription(deck?.description ?? '');
    setPending(false);
  }, [open, deck]);

  const submit = () => {
    const trimmed = title.trim();
    if (trimmed === '') {
      toast.error(C.titleRequired);
      return;
    }

    setPending(true);
    void onSubmit({ title: trimmed, description: description.trim() })
      .then(() => onClose())
      .catch(() => {
        // The page names the failure; the draft stays here so it is not lost.
      })
      .finally(() => setPending(false));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (pending ? undefined : next)}>
      <DialogContent phone="sheet" returnFocusTo={returnFocusTo}>
        <DialogHeader>
          <DialogTitle className="text-center">{deck ? C.editDeck : C.newDeck}</DialogTitle>
          <DialogDescription className="text-center">{C.subtitle}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="flashcards-deck-title">{C.deckTitleLabel}</Label>
            <Input
              id="flashcards-deck-title"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={C.deckTitlePlaceholder}
              autoFocus
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="flashcards-deck-description">{C.deckDescriptionLabel}</Label>
            <Textarea
              id="flashcards-deck-description"
              value={description}
              maxLength={2000}
              rows={2}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={C.deckDescriptionPlaceholder}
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
            {C.saveDeck}
          </HeroCtaButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
