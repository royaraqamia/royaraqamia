import { z } from 'zod';

import { createFlashcardsService } from '@/backend/config/flashcards';
import { createPlanGate } from '@/backend/config/plans';
import { errorResultAt } from '@/backend/middleware/http';
import { messageError } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  hasClozeMarker,
  normalizeCardText,
  normalizeDeckDescription,
  normalizeDeckTitle,
  type DeckDeleteInput,
  type DeckUpdateInput,
  type DeckWriteInput,
  type FlashcardDeleteInput,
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

/** The pull: every owned deck and card from the cursor the device holds. */
export async function syncFlashcards(query: URLSearchParams): Promise<HttpResult> {
  const since = query.get('since');
  if (since && Number.isNaN(Date.parse(since))) {
    return jsonResult(400, { success: false, error: 'تاريخ المزامنة غير صالح.' });
  }

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const snapshot = await createFlashcardsService(supabase).getSyncSnapshot(userId, since);
      return jsonResult(200, snapshot);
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
