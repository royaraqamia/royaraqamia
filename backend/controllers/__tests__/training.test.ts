import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSubmit = vi.fn();
const mockList = vi.fn();
const mockUpdate = vi.fn();
const mockListMine = vi.fn();
const mockUpdateOwned = vi.fn();
const mockEnroll = vi.fn();
const mockGetOptionalUser = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: async () => ({ user: null, client: null }),
    optional: () => mockGetOptionalUser(),
  });
});

vi.mock('@/backend/config/training', () => ({
  createDefaultTrainingApplicationService: () => ({
    submit: mockSubmit,
    list: mockList,
    update: mockUpdate,
    listMine: mockListMine,
    updateOwned: mockUpdateOwned,
    enroll: mockEnroll,
  }),
}));

vi.mock('@/backend/config/plans', () => ({
  createPlanGate: () => ({
    meter: async (_subject: unknown, _action: string, run: () => Promise<unknown>) => run(),
    meterMany: async (_u: string, _a: string, _c: number, run: () => Promise<unknown>) => run(),
    reserve: async () => 'event-1',
    release: async () => {},
    cap: async () => {},
    caps: async () => ({ plan: 'free', unlimited: false, caps: {} }),
    report: async () => ({ recorded: 0, alreadyRecorded: 0, refused: 0 }),
  }),
}));

import {
  enrollTrainingApplication,
  listMyTrainingApplications,
  listTrainingApplications,
  submitTrainingApplication,
  trainingApplicationEditRateLimitPolicy,
  trainingApplicationRateLimitPolicy,
  updateMyTrainingApplication,
  updateTrainingApplication,
} from '@/backend/controllers/training';
import { CohortCourseMismatchError } from '@/backend/shared/domain/training';
import {
  TrainingApplicationClosedError,
  TrainingApplicationEnrolledError,
  TrainingApplicationNotFoundError,
  TrainingApplicationRateLimitError,
} from '@/backend/services/training/training-application-service';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const VALID_BODY = {
  course_slug: 'build-digital-products',
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  cohort_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
};

const APPLICATION = {
  id: 'app-1',
  reference_code: 'TRN-2026-A7K2M9QX',
  status: 'new',
};

const ADMIN_IDENTITY = {
  userId: 'admin-1',
  userEmail: 'admin@example.com',
  supabase: {},
} as unknown as AdminIdentity;
const USER_IDENTITY = {
  userId: 'user-9',
  userEmail: 'user@example.com',
  supabase: {},
} as unknown as SessionIdentity;

describe('training controller: rate-limit policies', () => {
  it('keys the public application ceiling per IP and fail-closed', () => {
    expect(trainingApplicationRateLimitPolicy('1.2.3.4')).toEqual({
      key: 'training-apply:1.2.3.4',
      limit: 300,
      windowMs: 600_000,
      message: 'تم تجاوز الحد المسموح من المحاولات. الرجاء المحاولة بعد قليل.',
      failClosed: true,
    });
  });

  it('keys the applicant edit ceiling per user and fail-closed', () => {
    expect(trainingApplicationEditRateLimitPolicy('user-9')).toEqual({
      key: 'training-edit:user-9',
      limit: 20,
      windowMs: 600_000,
      message: 'تم تجاوز الحد المسموح من المحاولات. الرجاء المحاولة بعد قليل.',
      failClosed: true,
    });
  });
});

describe('training controller: submitTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });
    mockSubmit.mockResolvedValue(APPLICATION);
    mockList.mockResolvedValue({ data: [], total: 0 });
    mockUpdate.mockResolvedValue(APPLICATION);
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await submitTrainingApplication(
      { ...VALID_BODY, phone_whatsapp: 'nope' },
      '1.1.1.1'
    );

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, fieldErrors: { phone_whatsapp: 'رقم واتساب غير صحيح' } },
    });
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('returns the reference code on success', async () => {
    const result = await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, referenceCode: 'TRN-2026-A7K2M9QX' },
    });
  });

  it('attributes an anonymous submission to no user and marks the IP ceiling checked', async () => {
    await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), {
      ip: '1.1.1.1',
      userId: null,
      ipRateLimitChecked: true,
    });
  });

  it('attributes a signed-in submission to the session user', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: { id: 'user-9' }, client: {} });

    await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), {
      ip: '1.1.1.1',
      userId: 'user-9',
      ipRateLimitChecked: true,
    });
  });

  it('maps a closed course to 400', async () => {
    mockSubmit.mockRejectedValue(new TrainingApplicationClosedError());

    const result = await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 400, body: { success: false } });
  });

  it('maps a rate limit rejection to 429', async () => {
    mockSubmit.mockRejectedValue(new TrainingApplicationRateLimitError());

    const result = await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });

  it('maps an unexpected failure to 500 without leaking the cause', async () => {
    mockSubmit.mockRejectedValue(new Error('connection reset by peer'));

    const result = await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 500 });
    expect(JSON.stringify(result)).not.toContain('connection reset');
  });
});

describe('training controller: listTrainingApplications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({ data: [APPLICATION], total: 1 });
  });

  it('returns rows for an admin', async () => {
    const result = await listTrainingApplications(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({ status: 200, body: { total: 1 } });
  });

  it('passes a known status filter through', async () => {
    await listTrainingApplications(ADMIN_IDENTITY, 1, 20, 'contacted');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: 'contacted' }));
  });

  it('drops an unknown status filter instead of failing', async () => {
    await listTrainingApplications(ADMIN_IDENTITY, 1, 20, 'archived');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: undefined }));
  });

  it('clamps a hostile page size', async () => {
    await listTrainingApplications(ADMIN_IDENTITY, 1, 100000);

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 100 }));
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listTrainingApplications(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذر تحميل الطلبات.' },
    });
  });
});

describe('training controller: updateTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue(APPLICATION);
  });

  it('rejects an unknown status', async () => {
    const result = await updateTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      status: 'archived',
    });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('returns the updated row', async () => {
    const result = await updateTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      status: 'contacted',
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
  });

  it('maps a missing application to 404', async () => {
    mockUpdate.mockRejectedValue(new TrainingApplicationNotFoundError());

    const result = await updateTrainingApplication(ADMIN_IDENTITY, 'missing', {
      status: 'contacted',
    });

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('maps an enrolled application to the typed 409 conflict', async () => {
    mockUpdate.mockRejectedValue(new TrainingApplicationEnrolledError());

    const result = await updateTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      status: 'contacted',
    });

    expect(result).toMatchObject({ status: 409, body: { success: false } });
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    const result = await updateTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      status: 'contacted',
    });

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر تحديث الطلب.' },
    });
  });
});

describe('training controller: enrollTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnroll.mockResolvedValue(APPLICATION);
  });

  it('rejects a missing cohort_id with a field error', async () => {
    const result = await enrollTrainingApplication(ADMIN_IDENTITY, 'app-1', {});

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockEnroll).not.toHaveBeenCalled();
  });

  it('enrolls with the chosen cohort', async () => {
    const result = await enrollTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      cohort_id: VALID_BODY.cohort_id,
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockEnroll).toHaveBeenCalledWith('app-1', VALID_BODY.cohort_id);
  });

  it('maps a cohort from another course to a typed 400, not a 500', async () => {
    mockEnroll.mockRejectedValue(new CohortCourseMismatchError());

    const result = await enrollTrainingApplication(ADMIN_IDENTITY, 'app-1', {
      cohort_id: VALID_BODY.cohort_id,
    });

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, error: 'هذه الدُّفعة تخص دورةً أخرى غير دورة الطَّلب.' },
    });
  });
});

describe('training controller: listMyTrainingApplications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMine.mockResolvedValue([APPLICATION]);
  });

  it('reads the applications scoped to the resolved identity', async () => {
    const result = await listMyTrainingApplications(USER_IDENTITY);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockListMine).toHaveBeenCalledWith('user-9');
  });
});

describe('training controller: updateMyTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateOwned.mockResolvedValue(APPLICATION);
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await updateMyTrainingApplication(USER_IDENTITY, 'app-1', {
      course_slug: 'x',
    });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdateOwned).not.toHaveBeenCalled();
  });

  it('edits the application as the resolved user with the ceiling pre-checked', async () => {
    const result = await updateMyTrainingApplication(USER_IDENTITY, 'app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdateOwned).toHaveBeenCalledWith(
      'user-9',
      'app-1',
      expect.objectContaining({ cohort_id: VALID_BODY.cohort_id }),
      { rateLimitChecked: true }
    );
  });

  it('maps a request the visitor does not own to 404', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationNotFoundError());

    const result = await updateMyTrainingApplication(USER_IDENTITY, 'app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('maps an enrolled cohort change to 409', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationEnrolledError());

    const result = await updateMyTrainingApplication(USER_IDENTITY, 'app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 409, body: { success: false } });
  });

  it('maps an edit rate limit to 429', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationRateLimitError());

    const result = await updateMyTrainingApplication(USER_IDENTITY, 'app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });
});
