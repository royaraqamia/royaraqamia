import { createQuranSyncService } from '@/backend/config/quran';
import { createPlanGate } from '@/backend/config/plans';
import { errorResultAt } from '@/backend/middleware/http';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import { messageError } from '@/backend/transport/authenticated-handler';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { withAuthenticatedUser } from '@/backend/transport/session-handler';
import type { QuranBookmarkWrite, QuranPositionWrite } from '@/shared/contracts/quran';
import { parseSyncCursor } from '@/shared/contracts/sync';

/**
 * The Quran's sync endpoints (ADR-0056, P1b).
 *
 * They back no server-rendered surface: the reader paints from the Local Store
 * and these routes only carry the two owned records to and from the account, so
 * nothing here revalidates a path. Reading stays anonymous; these answer 401
 * without a session, and the client simply does not call them then.
 */

/** The pull: everything the reader owns, from the cursor the device holds. */
export async function syncQuran(query: URLSearchParams): Promise<HttpResult> {
  const parsed = parseSyncCursor(query.get('since'));
  if (!parsed.ok) {
    return jsonResult(400, { success: false, error: 'تاريخ المزامنة غير صالح.' });
  }
  const since = parsed.since;

  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const snapshot = await createQuranSyncService(supabase).getSyncSnapshot(userId, since);
      return jsonResult(200, snapshot);
    },
    { mapError: messageError(500, 'فشل مزامنة بيانات القرآن') }
  );
}

export async function saveQuranReadingPosition(body: QuranPositionWrite): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      await createQuranSyncService(supabase).saveReadingPosition(
        userId,
        { surah: body.surah, ayah: body.ayah },
        { clientId: body.clientId, updatedAt: body.updatedAt }
      );
      return jsonResult(200, { success: true });
    },
    { mapError: messageError(400, 'فشل حفظ موضع القراءة') }
  );
}

export async function saveQuranBookmark(body: QuranBookmarkWrite): Promise<HttpResult> {
  return withAuthenticatedUser(
    async ({ userId, supabase }) => {
      const service = createQuranSyncService(supabase);

      // A mark takes a slot only when it creates a row or revives a tombstone:
      // re-marking a live Ayah is an idempotent update that already holds its
      // slot, and an unmark frees one (ADR-0075). The DB trigger enforces the
      // same transition, so a raced check still cannot overfill the plan.
      if (!body.deletedAt) {
        const existing = await service.getBookmark(userId, body.surah, body.ayah);
        if (!existing || existing.deletedAt) {
          await createPlanGate().cap(userId, OWNED_ITEMS.quranBookmarks);
        }
      }

      await service.setBookmark(
        userId,
        { surah: body.surah, ayah: body.ayah, deletedAt: body.deletedAt ?? null },
        { clientId: body.clientId, updatedAt: body.updatedAt }
      );
      return jsonResult(200, { success: true });
    },
    { mapError: errorResultAt(400, 'فشل حفظ العلامة') }
  );
}
