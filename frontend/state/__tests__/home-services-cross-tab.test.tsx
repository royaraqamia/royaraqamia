import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as api from '@/frontend/api/home-services';
import {
  persistIdentity,
  readPersistedIdentity,
  userIdentity,
} from '@/frontend/shared/local-store/identity';
import { writeAccountHomeServices } from '@/frontend/shared/home-services-local';
import { resetReadCacheChannelForTests } from '@/frontend/state/cached-read/channel';
import * as session from '@/frontend/state/session-provider';
import { HomeServicesProvider, useHomeServices } from '@/frontend/state/home-services-provider';

vi.mock('@/frontend/state/session-provider', () => ({ useSession: vi.fn() }));
vi.mock('@/frontend/api/home-services', () => ({
  getHomeServices: vi.fn(),
  replaceHomeServices: vi.fn(),
}));

const useSession = vi.mocked(session.useSession);
const getHomeServices = vi.mocked(api.getHomeServices);
const replaceHomeServices = vi.mocked(api.replaceHomeServices);

class FakeBroadcastChannel {
  static endpoints = new Map<string, Set<FakeBroadcastChannel>>();
  static instances: FakeBroadcastChannel[] = [];

  onmessage: ((event: MessageEvent) => void) | null = null;
  closed = false;

  constructor(readonly name: string) {
    const group = FakeBroadcastChannel.endpoints.get(name) ?? new Set();
    group.add(this);
    FakeBroadcastChannel.endpoints.set(name, group);
    FakeBroadcastChannel.instances.push(this);
  }

  postMessage(data: unknown) {
    if (this.closed) throw new DOMException('BroadcastChannel is closed', 'InvalidStateError');
    for (const endpoint of FakeBroadcastChannel.endpoints.get(this.name) ?? []) {
      if (endpoint === this || endpoint.closed) continue;
      endpoint.onmessage?.({ data } as MessageEvent);
    }
  }

  close() {
    this.closed = true;
    FakeBroadcastChannel.endpoints.get(this.name)?.delete(this);
  }
}

const RealBroadcastChannel = globalThis.BroadcastChannel;

function sessionSays(user: { id: string } | null) {
  useSession.mockReturnValue({
    user,
    isLoading: false,
    session: null,
  } as unknown as ReturnType<typeof session.useSession>);
}

function renderProvider() {
  return renderHook(() => useHomeServices(), {
    wrapper: ({ children }) => <HomeServicesProvider>{children}</HomeServicesProvider>,
  });
}

function sibling(): FakeBroadcastChannel {
  return new FakeBroadcastChannel('royaraqamia:read-cache');
}

beforeEach(() => {
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    FakeBroadcastChannel as unknown as typeof BroadcastChannel;
  window.localStorage.clear();
  useSession.mockReset();
  getHomeServices.mockReset();
  replaceHomeServices.mockReset();
});

afterEach(() => {
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    RealBroadcastChannel;
  FakeBroadcastChannel.instances = [];
  FakeBroadcastChannel.endpoints.clear();
});

describe('HomeServicesProvider cross-tab sync', () => {
  it('paints the account strip a sibling tab saved without a navigation', async () => {
    sessionSays({ id: 'abc' });
    getHomeServices.mockResolvedValue(['/quran']);
    const { result } = renderProvider();
    await waitFor(() => expect(result.current.order).toEqual(['/quran']));

    writeAccountHomeServices('abc', ['/notes', '/quran']);
    act(() => {
      sibling().postMessage({ type: 'home-services', userId: 'abc' });
    });

    await waitFor(() => expect(result.current.order).toEqual(['/notes', '/quran']));
  });

  it('announces the account strip it saved to sibling tabs', async () => {
    sessionSays({ id: 'abc' });
    getHomeServices.mockResolvedValue(['/quran', '/athkar']);
    replaceHomeServices.mockResolvedValue({ success: true, data: ['/athkar', '/quran'] });
    const { result } = renderProvider();
    await waitFor(() => expect(result.current.order).toEqual(['/quran', '/athkar']));

    const outbound: unknown[] = [];
    const other = sibling();
    other.onmessage = (event) => outbound.push(event.data);

    await act(async () => {
      await result.current.reorder(['/athkar', '/quran']);
    });

    expect(outbound).toContainEqual({ type: 'home-services', userId: 'abc' });
  });

  it('syncs the guest strip across tabs too', async () => {
    sessionSays(null);
    const { result } = renderProvider();
    await waitFor(() => expect(result.current.status).toBe('ready'));

    window.localStorage.setItem('royaraqamia:home-services:v1', JSON.stringify(['/notes']));
    act(() => {
      sibling().postMessage({ type: 'home-services', userId: null });
    });

    await waitFor(() => expect(result.current.order).toEqual(['/notes']));
  });

  it('stops painting the account strip when a sibling signs out', async () => {
    sessionSays({ id: 'abc' });
    getHomeServices.mockResolvedValue(['/quran']);
    persistIdentity(userIdentity('abc'));
    const { result } = renderProvider();
    await waitFor(() => expect(result.current.order).toEqual(['/quran']));

    act(() => {
      sibling().postMessage({ type: 'purge', identity: userIdentity('abc') });
    });

    await waitFor(() => expect(result.current.order).toEqual([]));
    await waitFor(() => expect(readPersistedIdentity()).toBeNull());
  });
});
