import type { LocalIdentity } from '@/frontend/shared/local-store/identity';

/**
 * Cross-tab invalidation for the device read cache (#2405).
 *
 * One tiny BroadcastChannel shared by every cache subscriber in a tab. The
 * message never carries rows: it names the partition and key that moved and the
 * stamp it moved to, and a subscriber re-reads the shared durable tier only when
 * that stamp is newer than its own copy. A sign-out sends a purge instead, so a
 * sibling tab drops the account's memory and snapshots without a navigation.
 */
export const READ_CACHE_CHANNEL_NAME = 'royaraqamia:read-cache';

export type ReadCacheMessage =
  | { type: 'invalidate'; identity: LocalIdentity; key: string; updatedAt: number }
  | { type: 'purge'; identity: LocalIdentity | null }
  | { type: 'home-services'; userId: string | null };

type Listener = (message: ReadCacheMessage) => void;

const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;

function isIdentity(value: unknown): value is LocalIdentity {
  return (
    value === 'guest' ||
    (typeof value === 'string' && value.startsWith('user:') && value.length > 'user:'.length)
  );
}

function parseMessage(data: unknown): ReadCacheMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  const row = data as Record<string, unknown>;
  if (row.type === 'invalidate') {
    if (
      !isIdentity(row.identity) ||
      typeof row.key !== 'string' ||
      row.key.length === 0 ||
      typeof row.updatedAt !== 'number' ||
      !Number.isFinite(row.updatedAt)
    ) {
      return null;
    }
    return {
      type: 'invalidate',
      identity: row.identity,
      key: row.key,
      updatedAt: row.updatedAt,
    };
  }
  if (row.type === 'purge') {
    if (row.identity !== null && !isIdentity(row.identity)) return null;
    return { type: 'purge', identity: row.identity };
  }
  if (row.type === 'home-services') {
    if (row.userId !== null && typeof row.userId !== 'string') return null;
    return { type: 'home-services', userId: row.userId };
  }
  return null;
}

function openChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    const opened = new BroadcastChannel(READ_CACHE_CHANNEL_NAME);
    opened.onmessage = (event: MessageEvent) => {
      const message = parseMessage(event.data);
      if (!message) return;
      for (const listener of [...listeners]) listener(message);
    };
    channel = opened;
  } catch {
    channel = null;
  }
  return channel;
}

/** Listens for cross-tab cache messages while the caller is mounted. */
export function subscribeToReadCache(listener: Listener): () => void {
  listeners.add(listener);
  openChannel();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && channel) {
      try {
        channel.close();
      } catch {
        // A channel that was already closed is still a finished subscription.
      }
      channel = null;
    }
  };
}

/** Announces one cache change to sibling tabs; never throws and never carries rows. */
export function publishReadCache(message: ReadCacheMessage): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    if (listeners.size > 0) {
      openChannel()?.postMessage(message);
      return;
    }
    const sender = new BroadcastChannel(READ_CACHE_CHANNEL_NAME);
    try {
      sender.postMessage(message);
    } finally {
      sender.close();
    }
  } catch {
    // A browser without a usable channel keeps the single-tab cache working.
  }
}

/** Closes the shared channel so a test's fake endpoints cannot leak into the next. */
export function resetReadCacheChannelForTests(): void {
  listeners.clear();
  try {
    channel?.close();
  } catch {
    // Already closed.
  }
  channel = null;
}
