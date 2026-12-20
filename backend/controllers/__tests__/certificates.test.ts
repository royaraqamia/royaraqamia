import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockList = vi.fn();
const mockGetById = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockVerify = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/certificates', () => ({
  createAdminCertificatesService: () => ({
    list: mockList,
    getById: mockGetById,
    create: mockCreate,
    update: mockUpdate,
    delete: mockDelete,
  }),
  lookupVerifiedCertificate: (...args: unknown[]) => mockVerify(...args),
}));

import {
  createCertificate,
  deleteCertificate,
  getCertificateById,
  listCertificates,
  updateCertificate,
  verifyCertificateWithinCeiling,
} from '@/backend/controllers/certificates';
import {
  CertificateCodeFormatError,
  CertificateDuplicateCodeError,
  CertificateValidationError,
} from '@/backend/services/certificates/certificates-service';
import { RepositoryError } from '@/backend/shared/repository-error';
import type { AdminIdentity } from '@/backend/transport/admin-handler';

const CERTIFICATE = {
  id: 'cert-1',
  certificate_code: 'COMP-2026-ABCDEFGH',
  student_name: 'أحمد العلي',
  course_name: 'بناء المنتجات الرقمية',
  issue_date: '2026-01-01',
  expiration_date: null,
  grade_or_status: null,
  recipient_email: null,
  recipient_user_ids: [],
};

const FORM_DATA = {
  student_name: 'أحمد العلي',
  course_name: 'بناء المنتجات الرقمية',
  issue_date: '2026-01-01',
};

const ADMIN_IDENTITY = {
  userId: 'admin-1',
  userEmail: 'admin@example.com',
  supabase: {},
} as unknown as AdminIdentity;

async function readBody<T>(result: Awaited<ReturnType<typeof listCertificates>>): Promise<T> {
  if ('redirect' in result) {
    throw new Error('unexpected redirect');
  }
  return result.body as T;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue({ data: [CERTIFICATE], total: 1 });
  mockGetById.mockResolvedValue(CERTIFICATE);
  mockCreate.mockResolvedValue(CERTIFICATE);
  mockUpdate.mockResolvedValue(CERTIFICATE);
  mockDelete.mockResolvedValue(undefined);
  mockVerify.mockResolvedValue({ success: true, certificate: CERTIFICATE });
});

describe('listCertificates', () => {
  it('returns the frozen success payload for an admin', async () => {
    const result = await listCertificates(ADMIN_IDENTITY, 2, 10, 'أحمد');

    expect(result.status).toBe(200);
    await expect(readBody<{ data: unknown[]; total: number }>(result)).resolves.toEqual({
      data: [CERTIFICATE],
      total: 1,
    });
    expect(mockList).toHaveBeenCalledWith(2, 10, 'أحمد');
  });

  it('turns a negative page and page size into the first page at the default size', async () => {
    const result = await listCertificates(ADMIN_IDENTITY, -5, -6, '');

    expect(result.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith(1, 20, '');
  });

  it('clamps an oversized page size to the shared maximum', async () => {
    await listCertificates(ADMIN_IDENTITY, 1, 1_000_000, '');

    expect(mockList).toHaveBeenCalledWith(1, 100, '');
  });

  it('returns a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listCertificates(ADMIN_IDENTITY, 1, 20, '');

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.' },
    });
  });
});

describe('getCertificateById', () => {
  it('returns the certificate for an admin', async () => {
    const result = await getCertificateById(ADMIN_IDENTITY, 'cert-1');

    expect(result).toMatchObject({ status: 200, body: CERTIFICATE });
  });

  it('returns null for a missing certificate instead of a rejection', async () => {
    mockGetById.mockResolvedValue(null);

    const result = await getCertificateById(ADMIN_IDENTITY, 'missing');

    expect(result).toMatchObject({ status: 200, body: null });
  });

  it('returns a readable 500 on a genuine failure', async () => {
    mockGetById.mockRejectedValue(new Error('db down'));

    const result = await getCertificateById(ADMIN_IDENTITY, 'cert-1');

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.' },
    });
  });
});

describe('createCertificate', () => {
  it('created the certificate as the admin and returns the frozen payload', async () => {
    const result = await createCertificate(ADMIN_IDENTITY, {
      formData: FORM_DATA,
      customCode: 'COMP-2026-ABCDEFGH',
    });

    expect(result).toMatchObject({ status: 200, body: { success: true, data: CERTIFICATE } });
    expect(mockCreate).toHaveBeenCalledWith(FORM_DATA, 'COMP-2026-ABCDEFGH', 'admin-1');
  });

  it('maps a validation error to 400 with field errors', async () => {
    mockCreate.mockRejectedValue(
      new CertificateValidationError({ student_name: 'اسم الطالب قصير جداً' })
    );

    const result = await createCertificate(ADMIN_IDENTITY, { formData: FORM_DATA });

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, fieldErrors: { student_name: 'اسم الطالب قصير جداً' } },
    });
  });

  it('maps a code-format error to 400', async () => {
    mockCreate.mockRejectedValue(new CertificateCodeFormatError());

    const result = await createCertificate(ADMIN_IDENTITY, { formData: FORM_DATA });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
  });

  it('maps a duplicate code to 409', async () => {
    mockCreate.mockRejectedValue(new CertificateDuplicateCodeError());

    const result = await createCertificate(ADMIN_IDENTITY, { formData: FORM_DATA });

    expect(result).toMatchObject({ status: 409, body: { success: false } });
  });

  it('returns the operation-specific 500 on a genuine failure', async () => {
    mockCreate.mockRejectedValue(new Error('db down'));

    const result = await createCertificate(ADMIN_IDENTITY, { formData: FORM_DATA });

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'حدث خطأ أثناء إنشاء الشهادة' },
    });
  });
});

describe('updateCertificate', () => {
  it('returns the frozen success payload for an admin', async () => {
    const result = await updateCertificate(ADMIN_IDENTITY, 'cert-1', FORM_DATA);

    expect(result).toMatchObject({ status: 200, body: { success: true, data: CERTIFICATE } });
    expect(mockUpdate).toHaveBeenCalledWith('cert-1', FORM_DATA);
  });

  it('maps a validation error to 400 with field errors', async () => {
    mockUpdate.mockRejectedValue(
      new CertificateValidationError({ course_name: 'اسم الدورة قصير جداً' })
    );

    const result = await updateCertificate(ADMIN_IDENTITY, 'cert-1', FORM_DATA);

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, fieldErrors: { course_name: 'اسم الدورة قصير جداً' } },
    });
  });

  it('returns the operation-specific 500 on a genuine failure', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    const result = await updateCertificate(ADMIN_IDENTITY, 'cert-1', FORM_DATA);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'حدث خطأ أثناء تحديث الشهادة' },
    });
  });
});

describe('deleteCertificate', () => {
  it('returns the frozen success payload for an admin', async () => {
    const result = await deleteCertificate(ADMIN_IDENTITY, 'cert-1');

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockDelete).toHaveBeenCalledWith('cert-1');
  });

  it('returns the operation-specific 500 on a genuine failure', async () => {
    mockDelete.mockRejectedValue(new Error('db down'));

    const result = await deleteCertificate(ADMIN_IDENTITY, 'cert-1');

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'حدث خطأ أثناء حذف الشهادة' },
    });
  });
});

describe('verifyCertificateWithinCeiling', () => {
  const report = vi.fn();

  it('answers 200 with the verification body and never requires a session', async () => {
    const result = await verifyCertificateWithinCeiling('COMP-2026-ABCDEFGH', report);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockVerify).toHaveBeenCalledWith('COMP-2026-ABCDEFGH', report);
  });

  it('answers 200 with a failure body when verification throws', async () => {
    mockVerify.mockRejectedValue(new Error('boom'));

    const result = await verifyCertificateWithinCeiling('COMP-2026-ABCDEFGH', report);

    expect(result).toMatchObject({ status: 200, body: { success: false } });
  });

  it('answers 500 when the read fails, not a 200 not-found', async () => {
    mockVerify.mockRejectedValue(
      new RepositoryError('certificates.getByCode', new Error('db down'))
    );

    const result = await verifyCertificateWithinCeiling('COMP-2026-ABCDEFGH', report);

    expect(result).toMatchObject({ status: 500, body: { success: false } });
  });
});
