import { describe, it, expect, vi } from 'vitest';
import {
  createCertificateVerifier,
  CERT_CODE_REGEX,
  type CertificateVerifierDeps,
} from '@/backend/services/certificates/certificate-verification';
import type { Certificate, PublicCertificate } from '@/shared/contracts/certificates';
import type { CertificatesReader } from '@/backend/repositories/certificates/certificates-repository';

// ============================================================
// Test the certificate code validation logic
// ============================================================

describe('Certificate code format validation', () => {
  it('accepts valid COMP-YYYY-XXXXXXXX codes', () => {
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2C3D4')).toBe(true);
    expect(CERT_CODE_REGEX.test('COMP-2026-ABC23DEF')).toBe(true);
    expect(CERT_CODE_REGEX.test('COMP-2024-00000000')).toBe(true);
    expect(CERT_CODE_REGEX.test('COMP-2030-ZZZZZZZZ')).toBe(true);
  });

  it('rejects codes with wrong prefix', () => {
    expect(CERT_CODE_REGEX.test('CERT-2026-A1B2C3D4')).toBe(false);
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2C3D')).toBe(false);
  });

  it('rejects codes with lowercase letters', () => {
    expect(CERT_CODE_REGEX.test('COMP-2026-a1b2c3d4')).toBe(false);
  });

  it('rejects codes with special characters', () => {
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2-C3D4')).toBe(false);
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2C3D!')).toBe(false);
  });

  it('rejects codes that are too short', () => {
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2C3')).toBe(false);
    expect(CERT_CODE_REGEX.test('')).toBe(false);
  });

  it('rejects codes that are too long', () => {
    expect(CERT_CODE_REGEX.test('COMP-2026-A1B2C3D4E')).toBe(false);
  });

  it('rejects codes with invalid year format', () => {
    expect(CERT_CODE_REGEX.test('COMP-26-A1B2C3D4')).toBe(false);
    expect(CERT_CODE_REGEX.test('COMP-ABCD-A1B2C3D4')).toBe(false);
  });
});

// ============================================================
// Test the certificate verification service with injected deps
// ============================================================

const VALID_CODE = 'COMP-2026-A1B2C3D4';
const VISITOR_IP = '1.2.3.4';
const STUDENT_NAME = 'أحمد';

function makeDeps(overrides: Partial<CertificateVerifierDeps> = {}) {
  const repository: CertificatesReader = {
    getByCode: vi.fn(),
    getCodes: vi.fn(),
    list: vi.fn(),
    getById: vi.fn(),
    listByRecipient: vi.fn(),
  };

  const checkRateLimit = vi.fn<CertificateVerifierDeps['checkRateLimit']>(async () => true);
  const report = vi.fn<CertificateVerifierDeps['report']>();
  const captureException = vi.fn<CertificateVerifierDeps['captureException']>();

  return {
    repository,
    checkRateLimit,
    report,
    captureException,
    verifier: createCertificateVerifier({
      repository,
      checkRateLimit,
      report,
      captureException,
      ...overrides,
    }),
  };
}

const sampleCertificate = {
  id: '1',
  certificate_code: VALID_CODE,
  student_name: STUDENT_NAME,
  course_name: 'برمجة',
  issue_date: '2026-01-01',
  expiration_date: null,
  grade_or_status: null,
  created_at: '2026-01-01',
} as unknown as Certificate;

/** Nothing the caller sent may appear anywhere in a telemetry payload (#2452). */
function expectNoCallerInput(calls: unknown[]) {
  const serialised = JSON.stringify(calls);
  expect(serialised).not.toContain(VALID_CODE);
  expect(serialised).not.toContain(VISITOR_IP);
  expect(serialised).not.toContain(STUDENT_NAME);
}

describe('Certificate verification service', () => {
  it('trims whitespace and uppercases before lookup', async () => {
    const { verifier, repository, checkRateLimit } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(sampleCertificate);

    const result = await verifier.verifyCertificateByCode(
      `  ${VALID_CODE.toLowerCase()}  `,
      VISITOR_IP
    );

    expect(result.success).toBe(true);
    expect(repository.getByCode).toHaveBeenCalledWith(VALID_CODE);
    expect(checkRateLimit).toHaveBeenCalled();
  });

  it('returns format error and skips lookup for invalid codes', async () => {
    const { verifier, repository, checkRateLimit } = makeDeps();

    const result = await verifier.verifyCertificateByCode('NOT-A-CODE', VISITOR_IP);

    expect(result.success).toBe(false);
    expect(result.error).toContain('صيغة الرمز غير صالحة');
    expect(repository.getByCode).not.toHaveBeenCalled();
    // The ceiling comes first (#2452): a malformed code is still a request.
    expect(checkRateLimit).toHaveBeenCalledWith(`verify:${VISITOR_IP}`, 20, 60_000, {
      failClosed: true,
    });
  });

  it('answers a malformed code with the ceiling when the caller is already over it', async () => {
    const limiter = vi.fn<CertificateVerifierDeps['checkRateLimit']>(
      async (key: string) => !key.startsWith(`verify:${VISITOR_IP}`)
    );
    const { verifier, report } = makeDeps({ checkRateLimit: limiter });

    const result = await verifier.verifyCertificateByCode('NOT-A-CODE', VISITOR_IP);

    expect(result).toEqual({
      success: false,
      error: 'تم تجاوز الحد المسموح. الرجاء المحاولة بعد دقيقة.',
      rateLimited: true,
    });
    // One report, the rate limit's; the format branch never runs.
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({ kind: 'rate-limited', scope: 'ip' });
    expect(limiter).toHaveBeenCalledTimes(1);
    expectNoCallerInput(report.mock.calls);
  });

  it('does not key the code limiter on a malformed code', async () => {
    const { verifier, checkRateLimit } = makeDeps();

    await verifier.verifyCertificateByCode('NOT-A-CODE', VISITOR_IP);

    const keys = checkRateLimit.mock.calls.map(([key]) => key);
    expect(keys).toEqual([`verify:${VISITOR_IP}`]);
  });

  it('blocks requests that exceed the IP rate limit', async () => {
    const { verifier, repository, report } = makeDeps({
      checkRateLimit: vi.fn(async (key: string) => !key.startsWith(`verify:${VISITOR_IP}`)),
    });

    const result = await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(result).toEqual({
      success: false,
      error: 'تم تجاوز الحد المسموح. الرجاء المحاولة بعد دقيقة.',
      rateLimited: true,
    });
    expect(repository.getByCode).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({ kind: 'rate-limited', scope: 'ip' });
  });

  it('blocks requests that exceed the code rate limit (anti-enumeration)', async () => {
    const { verifier, repository, report } = makeDeps({
      checkRateLimit: vi.fn(async (key: string) => !key.includes(VALID_CODE)),
    });

    const result = await verifier.verifyCertificateByCode(VALID_CODE, '9.9.9.9');

    expect(result.success).toBe(false);
    expect(result.rateLimited).toBe(true);
    expect(repository.getByCode).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({ kind: 'rate-limited', scope: 'code' });
  });

  it('returns not-found error when repository returns null', async () => {
    const { verifier, repository, report } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    const result = await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(result.success).toBe(false);
    expect(result.error).toContain('لم يتم العثور');
    expect(report).toHaveBeenCalledWith({ kind: 'not-found' });
    expectNoCallerInput(report.mock.calls);
  });

  it('returns the certificate on success', async () => {
    const { verifier, repository } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(sampleCertificate);

    const result = await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(result).toEqual({ success: true, certificate: sampleCertificate });
  });

  it('reports the verified outcome without the code, the student or the IP', async () => {
    const { verifier, repository, report } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(sampleCertificate);

    await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({ kind: 'verified' });
    expectNoCallerInput(report.mock.calls);
  });

  it('strips internal recipient fields from the public response', async () => {
    const { verifier, repository } = makeDeps();
    const fullCertificate = {
      ...sampleCertificate,
      recipient_email: 'student@example.com',
      recipient_user_ids: ['9f0d8b3e-6b2a-4d4c-9f1e-2c3d4e5f6a7b'],
    } as unknown as Certificate;
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(fullCertificate);

    const result = await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(result.success).toBe(true);
    const publicCert = (result as { certificate: PublicCertificate }).certificate;
    expect(publicCert).not.toHaveProperty('recipient_email');
    expect(publicCert).not.toHaveProperty('recipient_user_ids');
  });

  it('looks up without a ceiling and reports to the caller that installed one', async () => {
    const { verifier, repository, checkRateLimit, report } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(sampleCertificate);
    const seamReport = vi.fn();

    const result = await verifier.lookupVerified(VALID_CODE, seamReport);

    expect(result).toEqual({ success: true, certificate: sampleCertificate });
    // The descriptor ran both ceilings before this call (#2470).
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(seamReport).toHaveBeenCalledWith({ kind: 'verified' });
    expectNoCallerInput(seamReport.mock.calls);
  });

  it('reports not-found through the caller without leaking the code', async () => {
    const { verifier, repository, checkRateLimit } = makeDeps();
    (repository.getByCode as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const seamReport = vi.fn();

    const result = await verifier.lookupVerified(VALID_CODE, seamReport);

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('لم يتم العثور'),
    });
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(seamReport).toHaveBeenCalledWith({ kind: 'not-found' });
    expectNoCallerInput(seamReport.mock.calls);
  });

  it('reports unexpected errors and returns a generic message', async () => {
    const { verifier, repository, captureException } = makeDeps();
    const boom = new Error('db down');
    (repository.getByCode as ReturnType<typeof vi.fn>).mockRejectedValue(boom);

    const result = await verifier.verifyCertificateByCode(VALID_CODE, VISITOR_IP);

    expect(result.success).toBe(false);
    expect(result.error).toContain('حدث خطأ غير متوقع');
    expect(captureException).toHaveBeenCalledWith(boom, expect.any(Object));
    // The exception path is the one a caller reaches most cheaply, so it carries
    // the least: no code, no address.
    expectNoCallerInput(captureException.mock.calls);
  });
});
