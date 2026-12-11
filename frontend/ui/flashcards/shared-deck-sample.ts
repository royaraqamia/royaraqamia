import type { DeckSharePreview } from '@/shared/contracts/flashcards';

import { FLASHCARDS_COPY as C } from './flashcards-copy';

/**
 * A public sample of the shared-deck document (#2356).
 *
 * A share token is minted at random per deck, so the live weight gate had no
 * document it could price for `/cards/shared/[token]`: the literal it sampled
 * could never be a member's link and answered 404. This sample is the
 * repository's own snapshot instead — a static sibling route at exactly the
 * sample token, which shadows the dynamic route for that path only.
 *
 * It is deliberately a valid-looking token (`DECK_SHARE_TOKEN_PATTERN`) so the
 * sample matrix never names a path the route's own contract would reject, and
 * it is unlisted and `noindex`: a measurement fixture a reader can open, not a
 * page the product advertises.
 *
 * The preview is drawn from the product's own copy and a few illustrative
 * cards, then rendered through the real `SharedDeckPreview`, so the build and
 * runtime gates price the same component a member's link renders.
 */
export const DECK_SHARE_SAMPLE_TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export const DECK_SHARE_SAMPLE_PREVIEW: DeckSharePreview = {
  title: C.sharedSampleTitle,
  description: C.sharedSampleDescription,
  cardCount: 3,
  cards: [
    {
      kind: 'basic',
      front: 'ما هي المراجعة المتباعدة؟',
      back: 'مراجعة البطاقة على فواصل متزايدة، قبل أن تنساها بقليل.',
    },
    {
      kind: 'cloze',
      front: 'تعود البطاقة التي لم أتذكّرها {{c1::قريبًا}}.',
      back: '',
    },
    {
      kind: 'basic',
      front: 'ماذا تضع في وجه البطاقة؟',
      back: 'سؤالًا واحدًا قصيرًا، وإجابته في الوجه الآخر.',
    },
  ],
  createdAt: '2026-12-11T00:00:00.000Z',
};
