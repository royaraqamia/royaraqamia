import { prefetchRead, type PrefetchHandle } from '@/frontend/state/cached-read';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { ACCOUNT_USAGE_KEY, readAccountUsage } from './account-reads';

/**
 * The account tab's first read, filled before the tab mounts (#2400).
 *
 * The card's own document is a shell; the usage object is read after mount, so
 * a tab tap was the shell then the request. Warming it on the bar's intent
 * gesture leaves the mount painting the copy the tab was warmed with — the same
 * entry `useMyUsage` reads, `persist: false` included, because the card's small
 * object does not need the durable tier.
 *
 * Only the tab's own read is warmed: the plan page is a drill-down, and its
 * read belongs to the tap that opens it. The caller passes a resolved session
 * id, because a remembered identity whose session has not answered must not
 * start a request it cannot authorize. Loaded lazily from the bar's handler, so
 * a route that never asks for `/account` pays none of it.
 */
export function warmAccountUsage(userId: string): PrefetchHandle {
  return prefetchRead({
    identity: userIdentity(userId),
    key: ACCOUNT_USAGE_KEY,
    read: readAccountUsage,
    persist: false,
  });
}
