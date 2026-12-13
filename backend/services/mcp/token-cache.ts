import type { McpUserContext } from './session';

/**
 * Process-local cache of resolved MCP contexts, keyed by access-token hash.
 *
 * `resolveMcpContext` populates it so a burst of requests bearing the same
 * bearer token does not rebuild the user-scoped Supabase client per request.
 * It is a *performance* layer only: the cache never decides whether a request is
 * authorized. Every hit is re-verified against `mcp_oauth_tokens` first, so a
 * revocation, expiry or rotation is authoritative on the very next request even
 * when another process handled it — the one thing a per-process `Map` cannot
 * observe. The invalidators below are a local optimization on top of that: the
 * instance that handled a revoke drops its own entries eagerly.
 *
 * The map is *bounded* (#2455). A rotation drops its predecessor through
 * `invalidateTokenCache`, so in the usual case one connection holds one entry —
 * but that invalidator needs the access row to still exist, and the nightly
 * sweep deletes expired rows. An entry whose row was swept before the client
 * refreshed, or whose grant was abandoned without a revoke, has nothing left to
 * remove it and used to sit here until the next deploy. `TOKEN_CACHE_MAX_ENTRIES`
 * makes the size a contract instead of a function of traffic, the least recently
 * used entry is evicted past the cap, and every write sweeps what has already
 * expired. `tokenCacheStats()` is what the `[memory]` line reports.
 */

/**
 * Enough for every connection a burst can plausibly hold while staying small:
 * the entry holds a Supabase client, measured at 16.4 KiB, so the whole map is
 * bounded at roughly 8 MiB of the process's 1 GiB heap.
 */
export const TOKEN_CACHE_MAX_ENTRIES = 500;

interface Entry {
  ctx: McpUserContext;
  expiresAt: number;
}

const TOKEN_CACHE = new Map<string, Entry>();

function sweepExpired(now: number): void {
  for (const [tokenHash, entry] of TOKEN_CACHE) {
    if (entry.expiresAt <= now) TOKEN_CACHE.delete(tokenHash);
  }
}

/** Return the cached context for a token hash, or null when absent or expired. */
export function getCachedContext(tokenHash: string): McpUserContext | null {
  const cached = TOKEN_CACHE.get(tokenHash);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    TOKEN_CACHE.delete(tokenHash);
    return null;
  }
  // Re-insert so the eviction order is least *recently used*, not insertion.
  TOKEN_CACHE.delete(tokenHash);
  TOKEN_CACHE.set(tokenHash, cached);
  return cached.ctx;
}

/** Cache a resolved context until `ttlMs` elapses (floored at 1s). */
export function setCachedContext(tokenHash: string, ctx: McpUserContext, ttlMs: number): void {
  const now = Date.now();
  // Cheap at this bound, and it keeps expired entries from spending the cap.
  sweepExpired(now);
  if (!TOKEN_CACHE.has(tokenHash) && TOKEN_CACHE.size >= TOKEN_CACHE_MAX_ENTRIES) {
    const oldest = TOKEN_CACHE.keys().next();
    if (!oldest.done) TOKEN_CACHE.delete(oldest.value);
  }
  TOKEN_CACHE.set(tokenHash, { ctx, expiresAt: now + Math.max(ttlMs, 1000) });
}

/** Drop the cached context for one access token (called on revoke/rotate). */
export function invalidateTokenCache(tokenHash: string): void {
  TOKEN_CACHE.delete(tokenHash);
}

/** Drop every cached context belonging to a user (on "revoke all sessions"). */
export function invalidateUserCache(userId: string): void {
  for (const [hash, entry] of TOKEN_CACHE) {
    if (entry.ctx.userId === userId) TOKEN_CACHE.delete(hash);
  }
}

/** Drop the entire cache (tests, and process-wide resets). */
export function clearAllTokenCache(): void {
  TOKEN_CACHE.clear();
}

/** The map's size against its bound, for the process's `[memory]` line. */
export function tokenCacheStats(): { entries: number; maxEntries: number } {
  return { entries: TOKEN_CACHE.size, maxEntries: TOKEN_CACHE_MAX_ENTRIES };
}
