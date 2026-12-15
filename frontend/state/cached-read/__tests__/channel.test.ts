import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { userIdentity } from '@/frontend/shared/local-store/identity';
import {
  READ_CACHE_CHANNEL_NAME,
  publishReadCache,
  resetReadCacheChannelForTests,
  subscribeToReadCache,
  type ReadCacheMessage,
} from '@/frontend/state/cached-read/channel';

/** Two in-process endpoints on one channel name: each post reaches its sibling. */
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
const IDENTITY = userIdentity('channel-test');

beforeEach(() => {
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    FakeBroadcastChannel as unknown as typeof BroadcastChannel;
});

afterEach(() => {
  resetReadCacheChannelForTests();
  (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
    RealBroadcastChannel;
  FakeBroadcastChannel.instances = [];
  FakeBroadcastChannel.endpoints.clear();
});

describe('the read-cache channel', () => {
  it('carries an invalidation between two endpoints on the named channel', () => {
    const received: ReadCacheMessage[] = [];
    const unsubscribe = subscribeToReadCache((message) => received.push(message));
    const thisTab = FakeBroadcastChannel.instances[0]!;
    const sibling = new FakeBroadcastChannel(READ_CACHE_CHANNEL_NAME);

    expect(thisTab.name).toBe(READ_CACHE_CHANNEL_NAME);

    const message: ReadCacheMessage = {
      type: 'invalidate',
      identity: IDENTITY,
      key: 'screen',
      updatedAt: 42,
    };
    sibling.postMessage(message);
    expect(received).toEqual([message]);

    const outbound: unknown[] = [];
    sibling.onmessage = (event) => outbound.push(event.data);
    publishReadCache(message);
    expect(outbound).toEqual([message]);
    unsubscribe();
  });

  it('ignores malformed messages and sends a purge from a tab with no listener', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToReadCache(listener);
    const sibling = new FakeBroadcastChannel(READ_CACHE_CHANNEL_NAME);

    sibling.postMessage({ type: 'invalidate', identity: 'somewhere-else', key: 'x', updatedAt: 1 });
    sibling.postMessage({ type: 'invalidate', identity: IDENTITY, key: 'x', updatedAt: 'later' });
    sibling.postMessage(null);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();

    const received: unknown[] = [];
    sibling.onmessage = (event) => received.push(event.data);
    publishReadCache({ type: 'purge', identity: IDENTITY });
    expect(received).toEqual([{ type: 'purge', identity: IDENTITY }]);
    expect(
      FakeBroadcastChannel.instances
        .filter((endpoint) => endpoint !== sibling)
        .every((endpoint) => endpoint.closed)
    ).toBe(true);
  });

  it('is a no-op without BroadcastChannel', () => {
    (globalThis as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel =
      undefined as unknown as typeof BroadcastChannel;
    const unsubscribe = subscribeToReadCache(() => {});
    expect(() => publishReadCache({ type: 'purge', identity: IDENTITY })).not.toThrow();
    unsubscribe();
  });
});
