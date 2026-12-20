import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockWarn = vi.fn();
const mockRecord = vi.fn();

vi.mock('@/backend/shared/logger', () => ({
  logger: { info: vi.fn(), warn: (...args: unknown[]) => mockWarn(...args), error: vi.fn() },
}));
vi.mock('@/backend/config/observability', () => ({
  createAppFailureService: () => ({ record: (report: unknown) => mockRecord(report) }),
}));

import { recordAppFailure } from '@/backend/controllers/app-failures';

const CRASH = {
  version: 1,
  kind: 'crash',
  reason: 'uncaught',
  signature: 'java.lang.IllegalStateException',
  shell: { name: '1.0.21', code: 20021 },
  contracts: '05eb4c086b1b',
  frames: ['com.royaraqamia.app.Shell.onCreate(Shell.kt:9)'],
};

describe('recordAppFailure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('records a crash, names its release and answers the app', async () => {
    const result = await recordAppFailure(CRASH);

    expect(result).toEqual({ status: 200, body: { success: true } });
    expect(mockRecord).toHaveBeenCalledWith(CRASH);
    expect(mockWarn).toHaveBeenCalledWith('[app-failure]', {
      version: 1,
      kind: 'crash',
      reason: 'uncaught',
      signature: 'java.lang.IllegalStateException',
      shell: '1.0.21+20021',
      contracts: '05eb4c086b1b',
      pending: null,
      failed: null,
    });
  });

  it('records nothing a reporter did not send', async () => {
    await recordAppFailure({ ...CRASH, url: '/habitflow?token=abc', userId: 'x' });

    const context = mockWarn.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(context).sort()).toEqual([
      'contracts',
      'failed',
      'kind',
      'pending',
      'reason',
      'shell',
      'signature',
      'version',
    ]);
    // The frame list is the only place a stray URL could have hidden, and the
    // schema refuses it.
  });

  it('rejects anything outside the contract', async () => {
    for (const body of [
      null,
      {},
      { ...CRASH, kind: 'panic' },
      { ...CRASH, reason: 'refused' },
      { ...CRASH, contracts: 'latest' },
      { ...CRASH, shell: { name: '1.0.21', code: -1 } },
      { ...CRASH, version: 2 },
      { ...CRASH, frames: ['text with spaces'] },
    ]) {
      const result = await recordAppFailure(body);
      expect(result.status).toBe(400);
    }

    expect(mockRecord).not.toHaveBeenCalled();
    expect(mockWarn).not.toHaveBeenCalled();
  });
});
