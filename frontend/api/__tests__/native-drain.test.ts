import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  nativeAuthRestore: vi.fn(),
  drainOutboxes: vi.fn(),
  listExistingDatabases: vi.fn(),
}));

vi.mock('@/frontend/api/sync-products', () => ({ DRAINABLE_PRODUCTS: ['habitflow'] }));
vi.mock('@/frontend/shared/local-store/drain-entry', () => ({
  listExistingDatabases: mocks.listExistingDatabases,
}));
vi.mock('@/frontend/shared/local-store/drain-outbox', () => ({
  drainOutboxes: mocks.drainOutboxes,
}));
vi.mock('@/frontend/shared/native-auth', () => ({
  nativeAuthRestore: mocks.nativeAuthRestore,
}));

async function loadDrain() {
  vi.resetModules();
  return import('@/frontend/api/native-drain');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listExistingDatabases.mockResolvedValue(['habitflow__user:u-1']);
  mocks.drainOutboxes.mockResolvedValue([
    { product: 'habitflow', replayed: 1, pending: 0, failed: 0, error: null },
  ]);
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'RoyBundleDrain');
  Reflect.deleteProperty(globalThis, 'RoyShellDrain');
});

describe('the bundled outbox drain (#2509)', () => {
  it('drains every product for the signed-in member through the worker registry', async () => {
    mocks.nativeAuthRestore.mockResolvedValue({
      ok: true,
      state: {
        signedIn: true,
        userId: 'u-1',
        accessToken: 'a',
        expiresAt: 0,
        generation: 1,
        user: null,
      },
    });
    const { runNativeDrain } = await loadDrain();

    const report = await runNativeDrain();

    expect(mocks.drainOutboxes).toHaveBeenCalledWith({
      session: { userId: 'u-1' },
      products: ['habitflow'],
      existingDatabases: ['habitflow__user:u-1'],
    });
    expect(report).toMatchObject({ replayed: 1, pending: 0, failed: 0, error: null });
  });

  it('touches no store for a guest or an unreachable session', async () => {
    mocks.nativeAuthRestore.mockResolvedValue({
      ok: false,
      reason: 'unreachable',
      message: 'no radio',
      state: {
        signedIn: false,
        userId: null,
        accessToken: null,
        expiresAt: 0,
        generation: 0,
        user: null,
      },
    });
    const { runNativeDrain } = await loadDrain();

    const report = await runNativeDrain();

    expect(mocks.drainOutboxes).not.toHaveBeenCalled();
    expect(report).toMatchObject({ replayed: 0, pending: 0, error: 'no radio' });
  });

  it('shares one run across concurrent callers', async () => {
    mocks.nativeAuthRestore.mockResolvedValue({
      ok: true,
      state: {
        signedIn: true,
        userId: 'u-1',
        accessToken: 'a',
        expiresAt: 0,
        generation: 1,
        user: null,
      },
    });
    const { runNativeDrain } = await loadDrain();

    await Promise.all([runNativeDrain(), runNativeDrain()]);

    expect(mocks.nativeAuthRestore).toHaveBeenCalledTimes(1);
    expect(mocks.drainOutboxes).toHaveBeenCalledTimes(1);
  });
});
