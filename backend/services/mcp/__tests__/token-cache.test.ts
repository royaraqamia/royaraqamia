import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  clearAllTokenCache,
  getCachedContext,
  invalidateTokenCache,
  invalidateUserCache,
  setCachedContext,
  tokenCacheStats,
  TOKEN_CACHE_MAX_ENTRIES,
} from '../token-cache';
import type { McpUserContext } from '../session';

const TTL_MS = 5 * 60 * 1000;

function context(userId = 'user-1'): McpUserContext {
  return {
    userId,
    email: `${userId}@example.com`,
    isAdmin: false,
    scopes: ['community.read'],
    clientId: 'client-1',
    tokenExpiresAt: Date.now() + TTL_MS,
    supabase: {} as McpUserContext['supabase'],
  };
}

/** Fill the map with `count` distinct keys, oldest first. */
function fill(count: number): void {
  for (let i = 0; i < count; i += 1) {
    setCachedContext(`hash-${i}`, context(`user-${i}`), TTL_MS);
  }
}

describe('token cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearAllTokenCache();
  });

  afterEach(() => {
    clearAllTokenCache();
    vi.useRealTimers();
  });

  it('serves a resolved context for the life of its ttl, then drops it', () => {
    setCachedContext('hash-a', context(), TTL_MS);

    expect(getCachedContext('hash-a')?.userId).toBe('user-1');

    vi.advanceTimersByTime(TTL_MS + 1);

    expect(getCachedContext('hash-a')).toBeNull();
    expect(tokenCacheStats().entries).toBe(0);
  });

  it('bounds the map and evicts the least recently used entry', () => {
    fill(TOKEN_CACHE_MAX_ENTRIES);
    expect(tokenCacheStats().entries).toBe(TOKEN_CACHE_MAX_ENTRIES);

    // Reading the oldest entry makes it the most recently used one, so the
    // next write must evict `hash-1` rather than `hash-0`.
    expect(getCachedContext('hash-0')?.userId).toBe('user-0');

    setCachedContext('hash-new', context('user-new'), TTL_MS);

    expect(tokenCacheStats().entries).toBe(TOKEN_CACHE_MAX_ENTRIES);
    expect(getCachedContext('hash-0')?.userId).toBe('user-0');
    expect(getCachedContext('hash-1')).toBeNull();
    expect(getCachedContext('hash-new')?.userId).toBe('user-new');
  });

  it('sweeps expired entries on write, so the cap counts live contexts', () => {
    fill(TOKEN_CACHE_MAX_ENTRIES);

    vi.advanceTimersByTime(TTL_MS + 1);
    setCachedContext('hash-live', context(), TTL_MS);

    expect(tokenCacheStats().entries).toBe(1);
    expect(getCachedContext('hash-live')?.userId).toBe('user-1');
  });

  it('reports its size against its bound', () => {
    fill(3);

    expect(tokenCacheStats()).toEqual({ entries: 3, maxEntries: TOKEN_CACHE_MAX_ENTRIES });
  });

  it('drops one token, or every token belonging to a user, on demand', () => {
    setCachedContext('hash-a', context('user-1'), TTL_MS);
    setCachedContext('hash-b', context('user-1'), TTL_MS);
    setCachedContext('hash-c', context('user-2'), TTL_MS);

    invalidateTokenCache('hash-a');
    expect(getCachedContext('hash-a')).toBeNull();
    expect(getCachedContext('hash-b')?.userId).toBe('user-1');

    invalidateUserCache('user-1');
    expect(getCachedContext('hash-b')).toBeNull();
    expect(getCachedContext('hash-c')?.userId).toBe('user-2');
  });
});
