import type { LinkRecord, LinksnapLocalStore } from '@/frontend/api/linksnap/local-store';
import {
  getLinksnapSyncSnapshot,
  type LinksnapSyncPage,
  type ShortenedLink,
} from '@/frontend/api/linksnap';
import { SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';

/**
 * The server half of LinkSnap's reconciliation, as a plain function (ADR-0060).
 *
 * Two callers, one implementation: the surface pulls with it on mount, focus,
 * reconnect and a Realtime hint, and the background tier pulls with it when
 * nobody is looking (`refresh-products.ts`). The read authenticates with the
 * session cookie, so a worker or the shell's drain page can run it without a
 * token it could never read. The merge is the store's own last-write-wins,
 * pending-aware one, so a pull cannot overwrite an undelivered write.
 *
 * The pull walks bounded keyset pages until the server says there is nothing
 * more (#2573), persisting the cursor after every page so an interrupted walk
 * resumes instead of re-downloading the first page. A `resetRequired` page asks
 * for a re-snapshot: confirmed rows are cleared first (queued intents kept),
 * then the authoritative pages merge in, so a delete whose tombstone was pruned
 * after a long offline spell still converges.
 *
 * Returns how many rows the server sent, which is all a refresh can report.
 */
export async function pullLinksnapData(store: LinksnapLocalStore): Promise<number> {
  let pulled = 0;
  let cursor = await store.getSyncCursor();

  for (let page = 0; page < SYNC_PULL_MAX_PAGES; page += 1) {
    const snapshot: LinksnapSyncPage = await getLinksnapSyncSnapshot(cursor);
    if (snapshot.resetRequired) await store.clearConfirmedLinks();
    await store.mergeServerData(snapshot.links.map(serverToRecord));
    pulled += snapshot.links.length;
    await store.setSyncCursor(snapshot.cursor);

    // A page with no cursor cannot be resumed; looping on `hasMore` without one
    // would spin forever on a server bug.
    if (!snapshot.hasMore || !snapshot.cursor) break;
    cursor = snapshot.cursor;
  }

  return pulled;
}

function serverToRecord(link: ShortenedLink): LinkRecord {
  return {
    clientId: link.clientId ?? link.code,
    code: link.code,
    originalUrl: link.originalUrl,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt ?? link.createdAt,
    expiresAt: link.expiresAt,
    isBlocked: link.isBlocked,
    passwordProtected: Boolean(link.passwordProtected),
    deletedAt: link.deletedAt ?? null,
  };
}
