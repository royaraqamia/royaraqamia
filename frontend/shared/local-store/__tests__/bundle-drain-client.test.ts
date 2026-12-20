import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runBundleOutboxDrain } from '@/frontend/shared/local-store/bundle-drain-client';

const BUNDLED_ORIGIN = 'https://localhost';

beforeEach(() => {
  vi.stubGlobal('location', { origin: BUNDLED_ORIGIN });
  (globalThis as { RoyShellAuth?: unknown }).RoyShellAuth = {};
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'RoyShellAuth');
  Reflect.deleteProperty(globalThis, 'RoyShellLocalStore');
  Reflect.deleteProperty(globalThis, 'RoyBundleDrain');
  vi.unstubAllGlobals();
});

describe('the bundled outbox drain trigger', () => {
  it('stays off on the web', () => {
    vi.stubGlobal('location', { origin: 'https://royaraqamia.com' });
    expect(runBundleOutboxDrain()).toBeNull();
  });

  it('does not load the legacy IndexedDB drain when the unified Local Store bridge is present', () => {
    const call = vi.fn();
    (globalThis as { RoyShellLocalStore?: unknown }).RoyShellLocalStore = { call };

    expect(runBundleOutboxDrain()).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});
