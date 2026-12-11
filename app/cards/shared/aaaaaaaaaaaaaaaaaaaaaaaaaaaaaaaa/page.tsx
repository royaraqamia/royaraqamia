import type { Metadata } from 'next';

import {
  DECK_SHARE_SAMPLE_PREVIEW,
  DECK_SHARE_SAMPLE_TOKEN,
} from '@/frontend/ui/flashcards/shared-deck-sample';
import { FLASHCARDS_COPY as C } from '@/frontend/ui/flashcards/flashcards-copy';
import { SharedDeckPreview } from '@/frontend/ui/flashcards/shared-deck-preview';

/**
 * The public sample the weight gates price for `/cards/shared/[token]` (#2356).
 *
 * weight-sample: /cards/shared/[token]
 *
 * A member's link carries a token minted at request time, so the dynamic route
 * has no `.next` document and its sample used to be a literal that could never
 * resolve. This static sibling route answers at exactly that sample token and
 * draws the same preview from the repository's own snapshot, which gives the
 * build gate a real artifact and the live gate a document the origin serves.
 *
 * Static segments win over the dynamic one, so a generated token never takes
 * this path; the sample is the one path the product reserves.
 */
export const metadata: Metadata = {
  title: C.sharedSampleTitle,
  robots: { index: false, follow: false },
};

export default function SharedDeckSamplePage() {
  return (
    <SharedDeckPreview token={DECK_SHARE_SAMPLE_TOKEN} preview={DECK_SHARE_SAMPLE_PREVIEW} sample />
  );
}
