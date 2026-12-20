import type { BlogpressLocalStore } from '@/frontend/api/blogpress/local-store';
import { getSyncSnapshot } from '@/frontend/api/blogpress';
import { SYNC_PULL_MAX_PAGES } from '@/shared/contracts/sync-page';

/**
 * The server half of BlogPress's reconciliation, as a plain function (ADR-0060).
 *
 * Two callers, one implementation: the editor surface pulls with it on open,
 * focus, reconnect and a Realtime hint, and the background tier pulls with it
 * when nobody is looking (`refresh-products.ts`). The merge is the store's own
 * last-write-wins, pending-aware one (ADR-0029), so a pull can never overwrite
 * a write that has not been delivered yet.
 *
 * The pull walks bounded keyset pages until the server says there is nothing
 * more (#2630), persisting the cursor only after the page's rows actually
 * merged so an interrupted walk resumes instead of re-downloading page one. A
 * `resetRequired` page asks for a re-snapshot: confirmed rows are cleared first
 * (queued intents kept), then the authoritative pages merge in, so a delete
 * whose tombstone was pruned after a long offline spell still converges.
 *
 * Returns how many rows the server sent, which is all a refresh can report.
 */
export async function pullBlogpressData(store: BlogpressLocalStore): Promise<number> {
  let pulled = 0;
  let cursor = await store.getSyncCursor();

  for (let page = 0; page < SYNC_PULL_MAX_PAGES; page += 1) {
    const snapshot = await getSyncSnapshot(cursor);
    if (snapshot.resetRequired) await store.clearConfirmedPosts();
    await store.mergeServerData(snapshot.posts);
    pulled += snapshot.posts.length;
    await store.setSyncCursor(snapshot.cursor);

    // A page with no cursor cannot be resumed; looping on `hasMore` without one
    // would spin forever on a server bug.
    if (!snapshot.hasMore || !snapshot.cursor) break;
    cursor = snapshot.cursor;
  }

  return pulled;
}
