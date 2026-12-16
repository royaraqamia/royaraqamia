import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

/**
 * #2593: the bundled `/account/memory` document paints a signed-in member's
 * facts and settings from the shell's sealed native cache, with every read to
 * the site origin refused. The memory page is a sensitive read, so the durable
 * copy is the bridge's store and never the WebView's plaintext IndexedDB.
 */

const session = vi.hoisted(() => ({ useSession: vi.fn() }));
vi.mock('@/frontend/state/session-provider', () => session);

import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { resetReadRegistry } from '@/frontend/state/cached-read/registry';
import { clearAllReadCaches } from '@/frontend/state/cached-read/store';
import { userIdentity } from '@/frontend/shared/local-store/identity';
import { MemoryView } from '../memory-view';

const BUNDLED_ORIGIN = 'https://localhost';
const SITE_ORIGIN = 'https://royaraqamia.com';
const IDENTITY = userIdentity('member-1');
const KEY = 'account:memory';
const NOW = Date.now();

const FACT = {
  id: 'memory-1',
  scope: 'account' as const,
  product: null,
  threadId: null,
  kind: 'fact' as const,
  text: 'الموعد الشهري في الخامس عشر',
  sourceTurnId: null,
  confidence: 1,
  createdAt: '2026-11-15T09:00:00.000Z',
  updatedAt: '2026-11-15T09:00:00.000Z',
};

const SETTINGS = { account: true, product: true, thread: false };

interface Call {
  method: string;
  payload: Record<string, unknown>;
}

interface SealedRow {
  data: string;
  updatedAt: number;
  version: number;
}

class FakeSealedCache {
  calls: Call[] = [];
  rows = new Map<string, SealedRow>();

  private key(payload: Record<string, unknown>): string {
    return `${String(payload.identity)}\u0000${String(payload.key)}\u0000${String(payload.version)}`;
  }

  seed(identity: string, key: string, version: number, data: unknown, updatedAt: number): void {
    this.rows.set(`${identity}\u0000${key}\u0000${version}`, {
      data: JSON.stringify(data),
      updatedAt,
      version,
    });
  }

  call = (id: string, method: string, payloadRaw: string) => {
    const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
    this.calls.push({ method, payload });
    let result: unknown;
    if (method === 'read') {
      const row = this.rows.get(this.key(payload));
      const maxAge = payload.maxAgeMs as number | null;
      const expired =
        row !== undefined && maxAge !== null && maxAge >= 0 && Date.now() - row.updatedAt > maxAge;
      result =
        row && !expired && row.version === payload.version
          ? { ok: true, entry: { data: row.data, updatedAt: row.updatedAt } }
          : { ok: true, entry: null };
    } else if (method === 'store') {
      this.rows.set(this.key(payload), {
        data: String(payload.data),
        updatedAt: Number(payload.updatedAt),
        version: Number(payload.version),
      });
      result = { ok: true, stored: true };
    } else if (method === 'remove') {
      this.rows.delete(this.key(payload));
      result = { ok: true };
    } else {
      result = { ok: true };
    }
    const callback = (globalThis as { __royaReadCacheCallback?: (id: string, raw: string) => void })
      .__royaReadCacheCallback;
    callback?.(id, JSON.stringify(result));
  };
}

beforeEach(() => {
  clearMemoryCache();
  resetReadRegistry();
  window.localStorage.clear();
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
  session.useSession.mockReturnValue({
    user: { id: 'member-1' },
    isLoading: false,
    hasLiveSession: true,
  });
});

afterEach(async () => {
  cleanup();
  Reflect.deleteProperty(globalThis, 'RoyShellReadCache');
  Reflect.deleteProperty(globalThis, '__royaReadCacheCallback');
  vi.unstubAllGlobals();
  await clearAllReadCaches();
});

describe('the bundled /account/memory document offline', () => {
  it('paints facts and settings from the sealed native cache with the site origin refused', async () => {
    const bridge = new FakeSealedCache();
    bridge.seed(
      IDENTITY,
      KEY,
      1,
      { facts: [FACT], settings: SETTINGS, nextCursor: null },
      NOW - 5_000
    );
    (globalThis as { RoyShellReadCache?: unknown }).RoyShellReadCache = bridge;

    const refused: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input.toString();
        refused.push(url);
        throw new TypeError('site origin refused');
      })
    );

    render(<MemoryView />);

    expect(await screen.findByText(FACT.text)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'تشغيل التذكّر' })).not.toBeChecked();

    await waitFor(() =>
      expect(refused.some((url) => new URL(url).pathname === '/api/account/memory')).toBe(true)
    );
    expect(refused.every((url) => new URL(url).origin === SITE_ORIGIN)).toBe(true);
    expect(bridge.calls.map((call) => call.method)).toContain('read');

    const databases = (await indexedDB.databases()).map((row) => row.name ?? '');
    expect(databases).not.toContain(`readcache__${IDENTITY}`);
  });

  it('draws the existing sign-in prompt for a guest in the bundle', async () => {
    session.useSession.mockReturnValue({ user: null, isLoading: false, hasLiveSession: false });

    render(<MemoryView />);

    expect(await screen.findByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Faccount%2Fmemory'
    );
  });
});
