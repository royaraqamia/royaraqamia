'use client';

import { useCallback, useEffect, useState } from 'react';
import { Link2, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import type { DeckShare, FlashcardDeck } from '@/shared/contracts/flashcards';
import { fetchDeckShare, shareDeck, unshareDeck } from '@/frontend/api/flashcards';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/frontend/ui/primitives/dialog';
import { Button } from '@/frontend/ui/primitives/button';
import { DialogActions } from '@/frontend/ui/shared/dialog-actions';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { showActionError } from '@/frontend/ui/plans/show-plan-error';
import { FLASHCARDS_COPY as C } from './flashcards-copy';

interface ShareDeckDialogProps {
  open: boolean;
  deck: FlashcardDeck;
  /** The deck's card count, so an empty deck is refused before a link is made. */
  cardCount: number;
  onClose: () => void;
}

function urlFor(token: string): string {
  return `${window.location.origin}/cards/shared/${token}`;
}

/**
 * The owner's half of a share link (ADR-0259, phase 6): show the deck's one
 * active link, rotate it, copy it, or revoke it.
 *
 * The link is a server-side snapshot, so this dialog is a signed-in surface; the
 * page asks for a session before opening it. Every write here answers with the
 * row the server holds, never with a token minted in the browser.
 */
export function ShareDeckDialog({ open, deck, cardCount, onClose }: ShareDeckDialogProps) {
  const [share, setShare] = useState<DeckShare | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setShare(null);
    setPending(false);
    setRevoking(false);
    setLoading(true);
    void fetchDeckShare(deck.id)
      .then((current) => {
        if (!cancelled) setShare(current);
      })
      .catch((error) => {
        if (!cancelled) showActionError(error, C.shareFailed);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [deck.id, open]);

  const copyLink = useCallback(async (token: string) => {
    try {
      await navigator.clipboard.writeText(urlFor(token));
      toast.success(C.shareCopied);
    } catch {
      // Clipboard access can be refused; the field still holds the link.
    }
  }, []);

  const create = async () => {
    setPending(true);
    try {
      const next = await shareDeck(deck.id);
      setShare(next);
      await copyLink(next.token);
    } catch (error) {
      showActionError(error, C.shareFailed);
    } finally {
      setPending(false);
    }
  };

  const revoke = async () => {
    if (!share) return;
    setRevoking(true);
    try {
      await unshareDeck(share.token);
      setShare(null);
      toast.success(C.shareRevoked);
    } catch (error) {
      showActionError(error, C.shareRevokeFailed);
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (pending || revoking ? undefined : next)}>
      <DialogContent phone="sheet">
        <DialogHeader>
          <DialogTitle className="text-center">
            {C.shareTitle.replace('{title}', deck.title || C.title)}
          </DialogTitle>
          <DialogDescription className="text-center">{C.shareBody}</DialogDescription>
        </DialogHeader>

        {cardCount === 0 ? (
          <p className="rounded-2xl border border-border/60 bg-muted/30 p-4 text-center text-sm text-muted-foreground">
            {C.shareEmpty}
          </p>
        ) : loading ? (
          <div
            className="h-20 animate-pulse rounded-2xl border border-border/40 bg-muted/30"
            aria-busy="true"
          />
        ) : share ? (
          <div className="flex flex-col gap-3">
            <label
              htmlFor="flashcards-share-link"
              className="text-sm font-bold text-muted-foreground"
            >
              {C.shareLinkLabel}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="flashcards-share-link"
                readOnly
                dir="ltr"
                value={urlFor(share.token)}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2 text-start text-xs text-foreground"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void copyLink(share.token)}
                className="shrink-0"
              >
                <Link2 className="size-4" aria-hidden="true" />
                {C.shareCopy}
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {C.sharedSnapshotNote}
            </p>
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-border/60 bg-muted/20 p-4 text-center text-sm text-muted-foreground">
            <Share2 className="size-4 shrink-0" aria-hidden="true" />
            {C.shareBody}
          </p>
        )}

        <DialogActions
          onCancel={onClose}
          secondary={
            share ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                isLoading={revoking}
                onClick={() => void revoke()}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                {!revoking && <Trash2 className="size-4" aria-hidden="true" />}
                {revoking ? C.shareRevoking : C.shareRevoke}
              </Button>
            ) : undefined
          }
        >
          <HeroCtaButton
            type="button"
            isLoading={pending}
            disabled={cardCount === 0 || loading}
            onClick={() => void create()}
            className="w-full sm:w-auto"
          >
            {pending ? C.shareCreating : C.shareCreate}
          </HeroCtaButton>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
