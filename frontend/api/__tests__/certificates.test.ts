import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRequest, mockRequestAnswer, MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    status?: number;

    constructor(message: string, status?: number) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }

    get isNetworkError(): boolean {
      return this.status === undefined;
    }
  }

  return { mockRequest: vi.fn(), mockRequestAnswer: vi.fn(), MockApiError };
});

vi.mock('@/frontend/transport/http', () => ({
  request: mockRequest,
  requestAnswer: mockRequestAnswer,
  ApiError: MockApiError,
}));

import { getCertificateById, getCertificates, verifyCertificateAttempt } from '../certificates';

// The admin console may not show "nothing here" for a request that never
// arrived (ADR-0031, #368).
describe('admin certificate reads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lets a failed list load through instead of answering an empty page', async () => {
    mockRequest.mockRejectedValue(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(getCertificates()).rejects.toBeInstanceOf(MockApiError);
  });

  it('keeps "not found" as the only empty answer for one certificate', async () => {
    mockRequest.mockRejectedValue(new MockApiError('غير موجود', 404));

    await expect(getCertificateById('abc')).resolves.toBeNull();
  });

  it('lets an unreachable certificate read through', async () => {
    mockRequest.mockRejectedValue(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(getCertificateById('abc')).rejects.toBeInstanceOf(MockApiError);
  });

  it('lets a server-answered certificate failure through too', async () => {
    mockRequest.mockRejectedValue(new MockApiError('الخدمة غير متاحة', 503));

    await expect(getCertificateById('abc')).rejects.toBeInstanceOf(MockApiError);
  });
});

describe('verifyCertificateAttempt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hands a success:false answer to the verifier unchanged, with its rate limit', async () => {
    const answer = {
      success: false,
      error: 'تم تجاوز الحد المسموح.',
      rateLimited: true,
    };
    mockRequestAnswer.mockResolvedValue({ data: answer, keepable: false });

    await expect(verifyCertificateAttempt('COMP-2026-A1B2C3D4')).resolves.toEqual({
      kind: 'answered',
      result: answer,
    });
  });

  it('keeps a request that never left apart from a server answer', async () => {
    mockRequestAnswer.mockRejectedValue(new MockApiError('تعذّر الاتصال بالخادم.'));

    await expect(verifyCertificateAttempt('COMP-2026-A1B2C3D4')).resolves.toEqual({
      kind: 'unreachable',
    });
  });

  it('does not call an HTTP failure a verdict about the code', async () => {
    mockRequestAnswer.mockRejectedValue(new MockApiError('الخدمة غير متاحة', 503));

    await expect(verifyCertificateAttempt('COMP-2026-A1B2C3D4')).resolves.toEqual({
      kind: 'answered',
      result: { success: false },
    });
  });
});
