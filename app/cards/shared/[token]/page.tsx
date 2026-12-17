import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { createPublicFlashcardsService } from '@/backend/config/flashcards';
import { checkRateLimit, deckSharePreviewRateLimitPolicy } from '@/backend/config/rate-limiter';
import { logger } from '@/backend/shared/logger';
import { clientAddress } from '@/backend/transport/http';
import { DECK_SHARE_TOKEN_PATTERN } from '@/shared/contracts/flashcards-constants';
import type { DeckSharePreview } from '@/shared/contracts/flashcards';
import { FLASHCARDS_COPY as C } from '@/frontend/ui/flashcards/flashcards-copy';
import { SharedDeckPreview } from '@/frontend/ui/flashcards/shared-deck-preview';

interface PageProps {
  params: Promise<{ token: string }>;
}

type SharedDeckState =
  { kind: 'found'; preview: DeckSharePreview } | { kind: 'missing' } | { kind: 'limited' };

/**
 * Reads one share token, once per request: `generateMetadata` and the page share
 * the `cache`, and the rate limit is charged once rather than twice.
 *
 * The preview is a public read of a snapshot (ADR-0259, phase 6). A revoked or
 * unknown token is a 404; the cap is per address because the whole deck travels
 * to the page for the copy either way, so the protection is on requests, not on
 * content.
 */
const loadSharedDeck = cache(async (token: string): Promise<SharedDeckState> => {
  if (!DECK_SHARE_TOKEN_PATTERN.test(token)) return { kind: 'missing' };

  const policy = deckSharePreviewRateLimitPolicy(clientAddress(await headers()));
  const allowed = await checkRateLimit(policy.key, policy.limit, policy.windowMs, {
    failClosed: policy.failClosed,
  });
  if (!allowed) return { kind: 'limited' };

  try {
    const preview = await createPublicFlashcardsService().getSharePreview(token);
    return preview ? { kind: 'found', preview } : { kind: 'missing' };
  } catch (error) {
    // A link's only honest failure is "not found": there is nothing else the
    // page can draw, and the log keeps the cause for the operator.
    logger.error('Failed to read the shared deck preview', { error: String(error) });
    return { kind: 'missing' };
  }
});

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const state = await loadSharedDeck(token.trim());

  if (state.kind !== 'found') {
    return {
      title: C.sharedNotFoundTitle,
      robots: { index: false, follow: false },
    };
  }

  return {
    title: state.preview.title || C.title,
    description: state.preview.description || C.subtitle,
    // A share link is unlisted by design: it is for the people it was sent to,
    // not for a search index.
    robots: { index: false, follow: false },
  };
}

export default async function SharedDeckPage({ params }: PageProps) {
  const { token } = await params;
  const state = await loadSharedDeck(token.trim());

  if (state.kind === 'missing') notFound();

  if (state.kind === 'limited') {
    return (
      <main className="mx-auto flex w-full max-w-md flex-col items-center gap-2 px-4 py-16 text-center">
        <h1 className="text-xl font-black text-foreground">{C.sharedLimitedTitle}</h1>
        <p className="text-sm text-muted-foreground">{C.sharedLimitedBody}</p>
      </main>
    );
  }

  return <SharedDeckPreview token={token.trim()} preview={state.preview} />;
}
