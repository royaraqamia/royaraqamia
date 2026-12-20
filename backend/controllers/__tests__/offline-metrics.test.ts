import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockInfo = vi.fn();
const mockCaptureMessage = vi.fn();

vi.mock('@sentry/nextjs', () => ({
  captureMessage: (...args: unknown[]) => mockCaptureMessage(...args),
}));
vi.mock('@/backend/shared/logger', () => ({
  logger: { info: (...args: unknown[]) => mockInfo(...args), warn: vi.fn(), error: vi.fn() },
}));

import { recordOfflineServe } from '@/backend/controllers/offline-metrics';

const REPORT = {
  version: 1,
  door: 'navigation-deadline',
  cache: { hits: 4, misses: 2, failures: 1 },
};

describe('recordOfflineServe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('writes the door class and the tallies as one log line', async () => {
    const result = await recordOfflineServe(REPORT);

    expect(result).toEqual({ status: 200, body: { success: true } });
    expect(mockInfo).toHaveBeenCalledWith('[offline-serve]', {
      version: 1,
      door: 'navigation-deadline',
      cache: { hits: 4, misses: 2, failures: 1 },
    });
  });

  it('records nothing but the door and the counts', async () => {
    await recordOfflineServe({ ...REPORT, url: '/rates', userId: 'x' });

    // The schema strips unknown keys, so a stray URL or id cannot reach the log.
    const context = mockInfo.mock.calls[0]?.[1];
    expect(context && Object.keys(context).sort()).toEqual(['cache', 'door', 'version']);
  });

  it('rejects anything that is not a known door', async () => {
    for (const body of [
      null,
      {},
      { ...REPORT, door: 'somewhere-else' },
      { ...REPORT, door: 'navigation-deadline', cache: { hits: -1, misses: 0, failures: 0 } },
      { ...REPORT, version: 2 },
    ]) {
      const result = await recordOfflineServe(body);
      expect(result.status).toBe(400);
    }

    expect(mockInfo).not.toHaveBeenCalled();
  });

  it('raises a regression door to a Sentry warning, one issue per door', async () => {
    await recordOfflineServe(REPORT);

    expect(mockCaptureMessage).toHaveBeenCalledWith('[offline-serve]', {
      level: 'warning',
      fingerprint: ['offline-serve', 'navigation-deadline'],
      tags: { 'offline.door': 'navigation-deadline', 'offline.version': '1' },
      extra: { cache: { hits: 4, misses: 2, failures: 1 } },
    });
  });

  it('keeps an accepted door at info, so the trend exists without paging', async () => {
    await recordOfflineServe({ ...REPORT, door: 'online-only-offline' });

    expect(mockCaptureMessage).toHaveBeenCalledWith(
      '[offline-serve]',
      expect.objectContaining({
        level: 'info',
        tags: { 'offline.door': 'online-only-offline', 'offline.version': '1' },
      })
    );
  });

  it('accepts a graceful prefix serve as its own door (#490)', async () => {
    // A prefix serve paints the parent's shell instead of failing, but it is
    // counted through the same beacon so the field can tell the fallback from a
    // real miss.
    const result = await recordOfflineServe({ ...REPORT, door: 'navigation-prefix' });

    expect(result).toEqual({ status: 200, body: { success: true } });
    expect(mockCaptureMessage).toHaveBeenCalledWith(
      '[offline-serve]',
      expect.objectContaining({
        level: 'info',
        tags: { 'offline.door': 'navigation-prefix', 'offline.version': '1' },
      })
    );
  });

  it('refuses the doors the withdrawn offline page owned', async () => {
    for (const door of ['no-fallback']) {
      const result = await recordOfflineServe({ ...REPORT, door });
      expect(result.status).toBe(400);
    }
  });

  it('never sends a malformed report or the stray keys it stripped', async () => {
    await recordOfflineServe({ ...REPORT, url: '/rates', userId: 'x' });
    await recordOfflineServe({ ...REPORT, door: 'somewhere-else' });

    expect(mockCaptureMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockCaptureMessage.mock.calls[0])).not.toContain('/rates');
    expect(JSON.stringify(mockCaptureMessage.mock.calls[0])).not.toContain('userId');
  });
});
