import { z } from 'zod';

import {
  createFlashcardsService,
  createPublicFlashcardsService,
} from '@/backend/config/flashcards';
import { createPlanGate } from '@/backend/config/plans';
import { errorResultAt } from '@/backend/middleware/http';
import {
  ApkgReadError,
  readApkg,
  type ApkgImport,
  type ApkgRejection,
} from '@/backend/services/flashcards/apkg';
import { logger } from '@/backend/shared/logger';
import { decodeSyncCursor, type SyncCursor } from '@/backend/shared/sync-page';
import { messageError } from '@/backend/transport/authenticated-handler';
import { NO_STORE, PUBLIC_CACHEABLE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  hasClozeMarker,
  normalizeCardText,
  normalizeDeckDescription,
  normalizeDeckTitle,
  DECK_SHARE_TOKEN_PATTERN,
  type DeckDeleteInput,
  type DeckShareCreateInput,
  type DeckUpdateInput,
  type DeckWriteInput,
  type FlashcardDeleteInput,
  type FlashcardImportReport,
  type FlashcardReviewInput,
  type FlashcardUpdateInput,
  type FlashcardWriteInput,
} from '@/shared/contracts/flashcards';

/**
 * Flashcards' sync endpoints (ADR-0259).
 *
 * `/cards` is a data-free shell that paints from the Local Store, so nothing
 * here revalidates a path. A guest writes to the device only; these answer 401
 * without a session, and the client does not call them then.
 */

const IdSchema = z.string().uuid();

/** Offline write metadata an Outbox replay carries (ADR-0029). */
function offlineMeta(input: { clientId?: string | null; updatedAt?: string }): {
  clientId?: string;
  updatedAt?: string;
} {
  const meta: { clientId?: string; updatedAt?: string } = {};
  if (input.clientId) meta.clientId = input.clientId;
  if (input.updatedAt) meta.updatedAt = input.updatedAt;
  return meta;
}

function invalidId(): HttpResult {
  return jsonResult(400, { success: false, error: 'المعرّف غير صالح.' });
}

/** The pull: one bounded page of owned decks and cards after the device's cursor (#2359). */
export async function syncFlashcards(query: URLSearchParams): Promise<HttpResult> {
  const since = query.get('since');
  let cursor: SyncCursor;
  try {
    cursor = decodeSyncCursor(since);
  } catch {
    // Same answer a malformed date got before paging: refuse it, touch nothing.
    return jsonResult(400, { success: false, error: 'تاريخ المزامنة غير صالح.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const page = await createFlashcardsService(supabase).getSyncSnapshot(userId, cursor);
      return jsonResult(200, page);
    },
    { mapError: messageError(500, 'فشل مزامنة البطاقات') }
  );
}

export async function createDeck(input: DeckWriteInput): Promise<HttpResult> {
  const clientId = input.clientId;
  if (!clientId) {
    return jsonResult(400, { success: false, error: 'معرّف المجموعة مطلوب.' });
  }

  const title = normalizeDeckTitle(input.title ?? '');
  const description = normalizeDeckDescription(input.description ?? '');

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createFlashcardsService(supabase);

      // A replay whose deck is already live holds its slot; only a first write
      // takes one (ADR-0075).
      const existing = await service.getDeck(userId, clientId);
      if (!existing || existing.deletedAt) {
        await createPlanGate().cap(userId, OWNED_ITEMS.flashcardDecks);
      }

      await service.saveDeck(
        userId,
        clientId,
        {
          title,
          description,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        },
        offlineMeta(input)
      );

      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل حفظ المجموعة') }
  );
}

export async function updateDeck(id: string, input: DeckUpdateInput): Promise<HttpResult> {
  if (!IdSchema.safeParse(id).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createFlashcardsService(supabase);
      const existing = await service.getDeck(userId, id);

      // An edit that lands on no row inserts one, so it takes a slot; an edit of
      // a live row holds the one it already has (ADR-0075).
      if (!existing) {
        await createPlanGate().cap(userId, OWNED_ITEMS.flashcardDecks);
      }

      await service.saveDeck(
        userId,
        id,
        {
          title: normalizeDeckTitle(input.title ?? existing?.title ?? ''),
          description: normalizeDeckDescription(input.description ?? existing?.description ?? ''),
        },
        offlineMeta(input)
      );

      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل تحديث المجموعة') }
  );
}

export async function deleteDeck(id: string, input: DeckDeleteInput): Promise<HttpResult> {
  if (!IdSchema.safeParse(id).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createFlashcardsService(supabase).deleteDeck(userId, id, offlineMeta(input));
      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل حذف المجموعة') }
  );
}

export async function createCard(input: FlashcardWriteInput): Promise<HttpResult> {
  const clientId = input.clientId;
  if (!clientId) {
    return jsonResult(400, { success: false, error: 'معرّف البطاقة مطلوب.' });
  }

  const front = normalizeCardText(input.front ?? '');
  const back = normalizeCardText(input.back ?? '');
  if (input.kind === 'cloze' && !hasClozeMarker(front)) {
    return jsonResult(400, {
      success: false,
      error: 'بطاقة الاستذكار المفرّغة تحتاج فراغًا مثل {{c1::الجواب}}.',
    });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createFlashcardsService(supabase);

      const deck = await service.getDeck(userId, input.deckId);
      if (!deck || deck.deletedAt) {
        return jsonResult(404, { success: false, error: 'المجموعة غير موجودة.' });
      }

      const existing = await service.getCard(userId, clientId);
      if (!existing || existing.deletedAt) {
        await createPlanGate().cap(userId, OWNED_ITEMS.flashcards);
      }

      await service.saveCard(
        userId,
        clientId,
        {
          deckId: input.deckId,
          kind: input.kind,
          front,
          back,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        },
        offlineMeta(input)
      );

      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل حفظ البطاقة') }
  );
}

export async function updateCard(id: string, input: FlashcardUpdateInput): Promise<HttpResult> {
  if (!IdSchema.safeParse(id).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createFlashcardsService(supabase);
      const existing = await service.getCard(userId, id);
      if (!existing || existing.deletedAt) {
        return jsonResult(404, { success: false, error: 'البطاقة غير موجودة.' });
      }

      const kind = input.kind ?? existing.kind;
      const front = input.front === undefined ? existing.front : normalizeCardText(input.front);
      const back = input.back === undefined ? existing.back : normalizeCardText(input.back);
      if (kind === 'cloze' && !hasClozeMarker(front)) {
        return jsonResult(400, {
          success: false,
          error: 'بطاقة الاستذكار المفرّغة تحتاج فراغًا مثل {{c1::الجواب}}.',
        });
      }

      await service.saveCard(
        userId,
        id,
        { deckId: existing.deckId, kind, front, back },
        offlineMeta(input)
      );

      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل تحديث البطاقة') }
  );
}

export async function deleteCard(id: string, input: FlashcardDeleteInput): Promise<HttpResult> {
  if (!IdSchema.safeParse(id).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createFlashcardsService(supabase).deleteCard(userId, id, offlineMeta(input));
      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل حذف البطاقة') }
  );
}

/**
 * A graded review. The card it grades is the server's own copy: the device sends
 * the grade, and the server schedules from the state it holds. `applied: false`
 * is a replay that changed nothing, which is still a success.
 */
export async function recordFlashcardReview(input: FlashcardReviewInput): Promise<HttpResult> {
  if (input.reviewedAt && Number.isNaN(Date.parse(input.reviewedAt))) {
    return jsonResult(400, { success: false, error: 'وقت المراجعة غير صالح.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const applied = await createFlashcardsService(supabase).recordReview(userId, input);
      if (applied === null) {
        return jsonResult(404, { success: false, error: 'البطاقة غير موجودة.' });
      }
      return jsonResult(200, { success: true, applied });
    },
    { mapError: errorResultAt(400, 'فشل تسجيل المراجعة') }
  );
}

/** What each refusal means to the person holding the file. */
const APKG_REFUSALS: Record<ApkgRejection | 'no-cards', string> = {
  empty: 'الملف فارغ.',
  'not-a-package': 'هذا الملف ليس حزمة Anki (.apkg) صالحة.',
  'too-large': 'الملف أكبر مما يمكن استيراده. صدّر مجموعة أصغر من Anki ثم حاول مرة أخرى.',
  'no-collection': 'لا يحتوي الملف على مجموعة Anki.',
  'unsupported-collection': 'تعذّرت قراءة مجموعة Anki في هذا الملف. صدّرها من Anki ثم أعد المحاولة.',
  'no-cards': 'لم نجد بطاقات نصية في هذا الملف. الصُّور والصوت لا تُستورد في هذه النسخة.',
};

/**
 * One `.apkg` upload, read on the server and written in one transaction
 * (ADR-0259).
 *
 * The import is a signed-in action on purpose. A visitor holds one deck and
 * five cards, so a real deck is a refusal by definition; and reading the
 * package here is what lets the ceiling, the deck's name and every card land
 * together instead of as a thousand Outbox intents the device would have to
 * replay one request at a time. The device mints `deckId` before it uploads, so
 * a retried upload finds its own deck and writes nothing twice.
 */
export async function importDeck(input: {
  fileName: string;
  deckId: string;
  bytes: Uint8Array;
}): Promise<HttpResult> {
  if (!IdSchema.safeParse(input.deckId).success) {
    return jsonResult(400, { success: false, error: 'معرّف المجموعة غير صالح.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      let imported: ApkgImport;
      try {
        imported = await readApkg(input.bytes, input.fileName);
      } catch (error) {
        if (error instanceof ApkgReadError) {
          return jsonResult(400, { success: false, error: APKG_REFUSALS[error.reason] });
        }
        throw error;
      }

      if (imported.cards.length === 0) {
        return jsonResult(400, { success: false, error: APKG_REFUSALS['no-cards'] });
      }

      const service = createFlashcardsService(supabase);

      // A replay holds the slots it already took; only a first import spends
      // them (ADR-0075).
      const existing = await service.getDeck(userId, input.deckId);
      if (!existing || existing.deletedAt) {
        const gate = createPlanGate();
        await gate.cap(userId, OWNED_ITEMS.flashcardDecks, 1);
        await gate.cap(userId, OWNED_ITEMS.flashcards, imported.cards.length);
      }

      const written = await service.importDeck(
        userId,
        input.deckId,
        imported.deckTitle,
        imported.cards
      );

      const report: FlashcardImportReport = {
        deckId: written.deckId,
        deckTitle: written.title,
        cards: written.cards,
        // A replay has no mapping to report: the rows are the ones the first
        // upload wrote, so the counts that describe *this* read are zero.
        notes: written.replayed ? 0 : imported.notes,
        skipped: written.replayed ? 0 : imported.skipped,
        extraFields: written.replayed ? 0 : imported.extraFields,
        droppedMedia: written.replayed ? 0 : imported.droppedMedia,
        replayed: written.replayed,
      };

      return jsonResult(200, { success: true, report });
    },
    { mapError: errorResultAt(400, 'فشل استيراد الملف') }
  );
}

/**
 * The owner's link for one deck: create it, read it, or revoke it (ADR-0259,
 * phase 6).
 *
 * Sharing is a signed-in action — the snapshot lives in `deck_shares`, not on
 * the device — and every call here is the session's own (RLS plus the explicit
 * owner in the query). A deck created offline but not yet flushed is not on the
 * server, so the answer is the same 404 as a deck that never existed.
 */
export async function createDeckShare(input: DeckShareCreateInput): Promise<HttpResult> {
  if (!IdSchema.safeParse(input.deckId).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const share = await createFlashcardsService(supabase).createDeckShare(userId, input.deckId);
      if (!share) {
        return jsonResult(404, {
          success: false,
          error: 'المجموعة غير موجودة أو لم تُزامَن بعد.',
        });
      }
      return jsonResult(200, { success: true, share });
    },
    { mapError: errorResultAt(400, 'تعذّر إنشاء رابط المشاركة') }
  );
}

export async function getDeckShare(deckId: string): Promise<HttpResult> {
  if (!IdSchema.safeParse(deckId).success) return invalidId();

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const share = await createFlashcardsService(supabase).getDeckShare(userId, deckId);
      return jsonResult(200, { success: true, share });
    },
    { mapError: errorResultAt(400, 'تعذّر قراءة رابط المشاركة') }
  );
}

export async function revokeDeckShare(token: string): Promise<HttpResult> {
  if (!DECK_SHARE_TOKEN_PATTERN.test(token)) {
    return jsonResult(404, { success: false, error: 'الرابط غير موجود.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const revoked = await createFlashcardsService(supabase).revokeDeckShare(userId, token);
      if (!revoked) return jsonResult(404, { success: false, error: 'الرابط غير موجود.' });
      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'تعذّر إلغاء الرابط') }
  );
}

/**
 * The public preview behind a share token, for the bundled `/cards/shared/[token]`
 * document (#2510).
 *
 * It is the same snapshot the public page already reads through the publishable
 * client and a security-definer projection. The IP ceiling runs at the route
 * descriptor, as it does on the page; this controller only validates the token
 * and turns the read into a JSON answer. A malformed, unknown or revoked token
 * is one 404, and an operator sees the cause in the log instead of the caller.
 */
export async function getSharedDeckPreview(token: string): Promise<HttpResult> {
  if (!DECK_SHARE_TOKEN_PATTERN.test(token)) {
    return jsonResult(
      404,
      { success: false, error: 'الرابط غير موجود أو أُلغي.' },
      { headers: NO_STORE }
    );
  }

  try {
    const preview = await createPublicFlashcardsService().getSharePreview(token);
    if (!preview) {
      return jsonResult(
        404,
        { success: false, error: 'الرابط غير موجود أو أُلغي.' },
        { headers: NO_STORE }
      );
    }
    return jsonResult(200, { success: true, preview }, { headers: PUBLIC_CACHEABLE });
  } catch (error) {
    logger.error('Failed to read the shared deck preview', { error: String(error) });
    return jsonResult(
      500,
      { success: false, error: 'تعذّر تحميل المجموعة.' },
      { headers: NO_STORE }
    );
  }
}

/**
 * Adding a shared deck to the caller's account.
 *
 * The snapshot is read from the link (the same public projection a visitor
 * sees), which answers 404 after a revoke, and the copy runs in one transaction
 * under the caller's identity — so the ceiling is priced against the receiver,
 * not the sender, and a refusal leaves no partial deck behind.
 */
export async function copySharedDeck(token: string): Promise<HttpResult> {
  if (!DECK_SHARE_TOKEN_PATTERN.test(token)) {
    return jsonResult(404, { success: false, error: 'الرابط غير موجود أو أُلغي.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createFlashcardsService(supabase);
      const preview = await service.getSharePreview(token);
      if (!preview) {
        return jsonResult(404, { success: false, error: 'الرابط غير موجود أو أُلغي.' });
      }

      const gate = createPlanGate();
      await gate.cap(userId, OWNED_ITEMS.flashcardDecks, 1);
      await gate.cap(userId, OWNED_ITEMS.flashcards, preview.cardCount);

      const copied = await service.copyShare(userId, token);
      if (!copied) {
        return jsonResult(404, { success: false, error: 'الرابط غير موجود أو أُلغي.' });
      }
      return jsonResult(200, { success: true, deck: copied });
    },
    { mapError: errorResultAt(400, 'تعذّر إضافة المجموعة') }
  );
}
