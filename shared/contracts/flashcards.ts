import { z } from 'zod';

import { toLatinDigits } from '@/shared/contracts/text';

/** A deck's title ceiling: a name, not a paragraph. */
export const DECK_TITLE_MAX = 200;
/** A deck's description: a sentence or two about what it holds. */
export const DECK_DESCRIPTION_MAX = 2_000;
/** One card side's ceiling: an ayah, a definition, a long sentence. */
export const CARD_TEXT_MAX = 10_000;
/**
 * Bytes one `.apkg` upload may be (ADR-0259). Shared so the picker can refuse a
 * file the server would, without reading it first.
 */
export const APKG_MAX_BYTES = 20 * 1024 * 1024;

export type FlashcardKind = 'basic' | 'cloze';
export type FlashcardState = 'new' | 'learning' | 'review' | 'relearning';
/** FSRS' four grades: Again, Hard, Good, Easy. */
export type FlashcardGrade = 1 | 2 | 3 | 4;

/**
 * One owned deck, as the device and the server both hold it (ADR-0259).
 *
 * The id is the client-minted UUIDv7 and the row's key on both sides, so a
 * replayed write is an upsert rather than a second deck. `deletedAt` is the
 * tombstone a delete syncs, and `updatedAt` is the last-write-wins stamp.
 */
export const FlashcardDeckSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  title: z.string(),
  description: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export type FlashcardDeck = z.infer<typeof FlashcardDeckSchema>;

/**
 * One reviewable card and its FSRS state (ADR-0259).
 *
 * `basic` is a front and a back; `cloze` keeps `{{c1::…}}` markers in `front`
 * and may keep an explanation in `back`. The scheduling fields are the
 * algorithm's own: `dueAt` is the next review, `stability` and `difficulty` are
 * FSRS' memory state, and `scheduledDays`/`learningSteps` are the interval and
 * the learning-step cursor the scheduler needs to resume.
 */
export const FlashcardSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  deckId: z.string(),
  kind: z.enum(['basic', 'cloze']),
  front: z.string(),
  back: z.string(),
  state: z.enum(['new', 'learning', 'review', 'relearning']),
  dueAt: z.string().nullable(),
  stability: z.number().nullable(),
  difficulty: z.number().nullable(),
  scheduledDays: z.number(),
  learningSteps: z.number(),
  reps: z.number(),
  lapses: z.number(),
  lastReviewedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export type Flashcard = z.infer<typeof FlashcardSchema>;

/**
 * One graded review, append-only (ADR-0259).
 *
 * It is the evidence the scheduler, the statistics and a later per-member
 * optimisation read; the card row carries only the current state. The id is the
 * client-minted review id, so a replayed grade is the same row and never a
 * second review.
 */
export const FlashcardReviewSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  cardId: z.string(),
  rating: z.number().int().min(1).max(4),
  stateBefore: z.enum(['new', 'learning', 'review', 'relearning']),
  stateAfter: z.enum(['new', 'learning', 'review', 'relearning']),
  elapsedDays: z.number(),
  scheduledDays: z.number(),
  stability: z.number().nullable(),
  difficulty: z.number().nullable(),
  reviewedAt: z.string(),
});

export type FlashcardReview = z.infer<typeof FlashcardReviewSchema>;

/**
 * The owned dataset for reconciliation. Reviews are not pulled in v1: the card
 * carries the current state, and the log is written by the device that graded
 * it (the server's copy is what a later optimisation reads).
 */
export const FlashcardsSyncResponseSchema = z.object({
  decks: z.array(FlashcardDeckSchema),
  cards: z.array(FlashcardSchema),
  /**
   * Opaque position to resume from, or null before the first pull. The client
   * never reads it, only sends it back and persists it — see
   * `shared/contracts/sync-page.ts` (#2359).
   */
  cursor: z.string().nullable(),
  /** Another page follows: pull again with `cursor` before this one is complete. */
  hasMore: z.boolean(),
});

export type FlashcardsSyncSnapshot = z.infer<typeof FlashcardsSyncResponseSchema>;

/** A title is kept as written apart from digit normalisation and the cap. */
export function normalizeDeckTitle(value: string): string {
  return toLatinDigits(value).slice(0, DECK_TITLE_MAX);
}

/** A description is kept as written apart from digit normalisation and the cap. */
export function normalizeDeckDescription(value: string): string {
  return toLatinDigits(value).slice(0, DECK_DESCRIPTION_MAX);
}

/** A card side is kept as written apart from digit normalisation and the cap. */
export function normalizeCardText(value: string): string {
  return toLatinDigits(value).slice(0, CARD_TEXT_MAX);
}

/**
 * A cloze card is only reviewable with at least one `{{cN::…}}` marker; the
 * check lives here so both sides agree on what a cloze is.
 */
export function hasClozeMarker(value: string): boolean {
  return /\{\{c\d+::[^}]*\}\}/.test(value);
}

export const DeckWriteSchema = z.object({
  clientId: z.string().uuid().optional().nullable(),
  title: z.string().max(DECK_TITLE_MAX).default(''),
  description: z.string().max(DECK_DESCRIPTION_MAX).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type DeckWriteInput = z.infer<typeof DeckWriteSchema>;

export const DeckUpdateSchema = z
  .object({
    clientId: z.string().uuid().optional().nullable(),
    title: z.string().max(DECK_TITLE_MAX).optional(),
    description: z.string().max(DECK_DESCRIPTION_MAX).optional(),
    updatedAt: z.string().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'لا يوجد تغيير لحفظه' });

export type DeckUpdateInput = z.infer<typeof DeckUpdateSchema>;

export const DeckDeleteSchema = z.object({
  updatedAt: z.string().optional(),
});

export type DeckDeleteInput = z.infer<typeof DeckDeleteSchema>;

export const FlashcardWriteSchema = z.object({
  clientId: z.string().uuid().optional().nullable(),
  deckId: z.string().uuid(),
  kind: z.enum(['basic', 'cloze']).default('basic'),
  front: z.string().max(CARD_TEXT_MAX).default(''),
  back: z.string().max(CARD_TEXT_MAX).default(''),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type FlashcardWriteInput = z.infer<typeof FlashcardWriteSchema>;

export const FlashcardUpdateSchema = z
  .object({
    clientId: z.string().uuid().optional().nullable(),
    kind: z.enum(['basic', 'cloze']).optional(),
    front: z.string().max(CARD_TEXT_MAX).optional(),
    back: z.string().max(CARD_TEXT_MAX).optional(),
    updatedAt: z.string().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'لا يوجد تغيير لحفظه' });

export type FlashcardUpdateInput = z.infer<typeof FlashcardUpdateSchema>;

export const FlashcardDeleteSchema = z.object({
  updatedAt: z.string().optional(),
});

export type FlashcardDeleteInput = z.infer<typeof FlashcardDeleteSchema>;

export const FlashcardReviewInputSchema = z.object({
  /** The review row's id: client-minted, so a replay is the same grade. */
  clientId: z.string().uuid(),
  cardId: z.string().uuid(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  /** When the grade happened; absent means now. An offline replay carries it. */
  reviewedAt: z.string().optional(),
});

export type FlashcardReviewInput = z.infer<typeof FlashcardReviewInputSchema>;

/**
 * What one `.apkg` import wrote, and what it could not keep (ADR-0259).
 *
 * The report is the screen's whole answer: the new deck, how many cards landed,
 * and the two things the product dropped rather than refused — media, and the
 * fields of a note type past the first two.
 */
export const FlashcardImportReportSchema = z.object({
  deckId: z.string(),
  deckTitle: z.string(),
  cards: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  extraFields: z.number().int().nonnegative(),
  droppedMedia: z.number().int().nonnegative(),
  /** True when this upload had already landed and wrote nothing this time. */
  replayed: z.boolean(),
});

export type FlashcardImportReport = z.infer<typeof FlashcardImportReportSchema>;

/**
 * A share token is 24 random bytes as base64url: 32 URL-safe characters the
 * server minted, never a value the client chooses (ADR-0259). The pattern is
 * shared so the route refuses a malformed token before it reaches the database.
 */
export const DECK_SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** How many cards a preview draws before "and N more". */
export const DECK_SHARE_SAMPLE_CARDS = 3;

/** One card as a snapshot holds it: content only, because a receiver starts their own schedule. */
export const SharedDeckCardSchema = z.object({
  kind: z.enum(['basic', 'cloze']),
  front: z.string(),
  back: z.string(),
});

export type SharedDeckCard = z.infer<typeof SharedDeckCardSchema>;

/**
 * What a share token answers with (ADR-0259, phase 6).
 *
 * It is the snapshot the link was made with, not the source deck: the public
 * preview draws the title, description and a sample, and the copy hands every
 * card to the receiver's store. It never carries the owner.
 */
export const DeckSharePreviewSchema = z.object({
  title: z.string(),
  description: z.string(),
  cardCount: z.number().int().nonnegative(),
  cards: z.array(SharedDeckCardSchema),
  createdAt: z.string(),
});

export type DeckSharePreview = z.infer<typeof DeckSharePreviewSchema>;

/** One active share of one deck, as the owner's dialog reads it. */
export const DeckShareSchema = z.object({
  token: z.string().regex(DECK_SHARE_TOKEN_PATTERN),
  createdAt: z.string(),
});

export type DeckShare = z.infer<typeof DeckShareSchema>;

/** Asking for (or rotating) a deck's link. */
export const DeckShareCreateSchema = z.object({
  deckId: z.string().uuid(),
});

export type DeckShareCreateInput = z.infer<typeof DeckShareCreateSchema>;

/** What one copy of a shared deck wrote into the receiver's account. */
export const CopiedDeckSchema = z.object({
  deckId: z.string(),
  title: z.string(),
  cards: z.number().int().nonnegative(),
});

export type CopiedDeck = z.infer<typeof CopiedDeckSchema>;
