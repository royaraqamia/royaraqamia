import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSubmit = vi.fn();
const mockList = vi.fn();
const mockUpdate = vi.fn();
const mockListMine = vi.fn();
const mockUpdateOwned = vi.fn();
const mockEnroll = vi.fn();
const mockGetSession = vi.fn();
const mockGetOptionalUser = vi.fn();
const mockGetAuthUser = vi.fn();
const mockSyncAdminAllowlistMirror = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/admin-allowlist', () => ({
  syncAdminAllowlistMirror: (emails: string[]) => mockSyncAdminAllowlistMirror(emails),
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  return identityDouble({
    session: () => mockGetSession(),
    optional: () => mockGetOptionalUser(),
    admin: async () => {
      const { user, client } = await mockGetAuthUser();
      if (!user) return { kind: 'anonymous' };
      if (user.email !== 'admin@example.com') return { kind: 'forbidden' };
      await mockSyncAdminAllowlistMirror(['admin@example.com']);
      return { kind: 'admin', identity: { user, client } };
    },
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
import { forbidden } from '@/backend/transport/refusal';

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

const ADMIN_SESSION = { user: { id: 'admin-1', email: 'admin@example.com' }, client: {} };
const NON_ADMIN_SESSION = { user: { id: 'user-2', email: 'user@example.com' }, client: {} };
const SIGNED_OUT = { user: null, client: {} };

describe('training controller: submitTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });
    mockSubmit.mockResolvedValue(APPLICATION);
    mockGetAuthUser.mockResolvedValue(ADMIN_SESSION);
    mockSyncAdminAllowlistMirror.mockResolvedValue(undefined);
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

  it('attributes an anonymous submission to no user', async () => {
    await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: null });
  });

  it('attributes a signed-in submission to the session user', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: { id: 'user-9' }, client: {} });

    await submitTrainingApplication(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: 'user-9' });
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
    mockGetAuthUser.mockResolvedValue(ADMIN_SESSION);
    mockSyncAdminAllowlistMirror.mockResolvedValue(undefined);
    mockList.mockResolvedValue({ data: [APPLICATION], total: 1 });
  });

  it('returns rows for an admin', async () => {
    const result = await listTrainingApplications(1, 20);

    expect(result).toMatchObject({ status: 200, body: { total: 1 } });
    expect(mockSyncAdminAllowlistMirror).toHaveBeenCalledWith(['admin@example.com']);
  });

  it('answers 401 when signed out and never reaches the service', async () => {
    mockGetAuthUser.mockResolvedValue(SIGNED_OUT);

    const result = await listTrainingApplications(1, 20);

    expect(result).toMatchObject({ status: 401 });
    expect(mockList).not.toHaveBeenCalled();
    expect(mockSyncAdminAllowlistMirror).not.toHaveBeenCalled();
  });

  it('answers 403 for a signed-in non-admin without querying', async () => {
    mockGetAuthUser.mockResolvedValue(NON_ADMIN_SESSION);

    const result = await listTrainingApplications(1, 20);

    expect(result).toMatchObject({ status: 403, body: forbidden().body });
    expect(mockList).not.toHaveBeenCalled();
  });

  it('passes a known status filter through', async () => {
    await listTrainingApplications(1, 20, 'contacted');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: 'contacted' }));
  });

  it('drops an unknown status filter instead of failing', async () => {
    await listTrainingApplications(1, 20, 'archived');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: undefined }));
  });

  it('clamps a hostile page size', async () => {
    await listTrainingApplications(1, 100000);

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 100 }));
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listTrainingApplications(1, 20);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذر تحميل الطلبات.' },
    });
  });
});

describe('training controller: updateTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue(ADMIN_SESSION);
    mockSyncAdminAllowlistMirror.mockResolvedValue(undefined);
    mockUpdate.mockResolvedValue(APPLICATION);
  });

  it('answers 401 when signed out before validating the body and never reaches the service', async () => {
    mockGetAuthUser.mockResolvedValue(SIGNED_OUT);

    const result = await updateTrainingApplication('app-1', { status: 'archived' });

    expect(result).toMatchObject({ status: 401 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('answers 403 for a signed-in non-admin without querying', async () => {
    mockGetAuthUser.mockResolvedValue(NON_ADMIN_SESSION);

    const result = await updateTrainingApplication('app-1', { status: 'contacted' });

    expect(result).toMatchObject({ status: 403 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('rejects an unknown status', async () => {
    const result = await updateTrainingApplication('app-1', { status: 'archived' });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('returns the updated row', async () => {
    const result = await updateTrainingApplication('app-1', { status: 'contacted' });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
  });

  it('maps a missing application to 404', async () => {
    mockUpdate.mockRejectedValue(new TrainingApplicationNotFoundError());

    const result = await updateTrainingApplication('missing', { status: 'contacted' });

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('maps an enrolled application to the typed 409 conflict', async () => {
    mockUpdate.mockRejectedValue(new TrainingApplicationEnrolledError());

    const result = await updateTrainingApplication('app-1', { status: 'contacted' });

    expect(result).toMatchObject({ status: 409, body: { success: false } });
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    const result = await updateTrainingApplication('app-1', { status: 'contacted' });

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر تحديث الطلب.' },
    });
  });
});

const USER_SESSION = { user: { id: 'user-9', email: 'user@example.com' }, client: {} };

describe('training controller: enrollTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthUser.mockResolvedValue(ADMIN_SESSION);
    mockSyncAdminAllowlistMirror.mockResolvedValue(undefined);
    mockEnroll.mockResolvedValue(APPLICATION);
  });

  it('answers 401 when signed out and never reaches the service', async () => {
    mockGetAuthUser.mockResolvedValue(SIGNED_OUT);

    const result = await enrollTrainingApplication('app-1', { cohort_id: VALID_BODY.cohort_id });

    expect(result).toMatchObject({ status: 401 });
    expect(mockEnroll).not.toHaveBeenCalled();
  });

  it('rejects a missing cohort_id with a field error', async () => {
    const result = await enrollTrainingApplication('app-1', {});

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockEnroll).not.toHaveBeenCalled();
  });

  it('enrolls with the chosen cohort', async () => {
    const result = await enrollTrainingApplication('app-1', { cohort_id: VALID_BODY.cohort_id });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockEnroll).toHaveBeenCalledWith('app-1', VALID_BODY.cohort_id);
  });

  it('maps a cohort from another course to a typed 400, not a 500', async () => {
    mockEnroll.mockRejectedValue(new CohortCourseMismatchError());

    const result = await enrollTrainingApplication('app-1', { cohort_id: VALID_BODY.cohort_id });

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, error: 'هذه الدُّفعة تخص دورةً أخرى غير دورة الطَّلب.' },
    });
  });
});

describe('training controller: listMyTrainingApplications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue(USER_SESSION);
    mockListMine.mockResolvedValue([APPLICATION]);
  });

  it('answers 401 when signed out and never reaches the service', async () => {
    mockGetSession.mockResolvedValue(SIGNED_OUT);

    const result = await listMyTrainingApplications();

    expect(result).toMatchObject({ status: 401 });
    expect(mockListMine).not.toHaveBeenCalled();
  });

  it('reads the applications scoped to the session user', async () => {
    const result = await listMyTrainingApplications();

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockListMine).toHaveBeenCalledWith('user-9');
  });
});

describe('training controller: updateMyTrainingApplication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue(USER_SESSION);
    mockUpdateOwned.mockResolvedValue(APPLICATION);
  });

  it('answers 401 when signed out before validating the body', async () => {
    mockGetSession.mockResolvedValue(SIGNED_OUT);

    const result = await updateMyTrainingApplication('app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 401 });
    expect(mockUpdateOwned).not.toHaveBeenCalled();
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await updateMyTrainingApplication('app-1', { course_slug: 'x' });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdateOwned).not.toHaveBeenCalled();
  });

  it('edits the application as the session user', async () => {
    const result = await updateMyTrainingApplication('app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdateOwned).toHaveBeenCalledWith(
      'user-9',
      'app-1',
      expect.objectContaining({ cohort_id: VALID_BODY.cohort_id })
    );
  });

  it('maps a request the visitor does not own to 404', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationNotFoundError());

    const result = await updateMyTrainingApplication('app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('maps an enrolled cohort change to 409', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationEnrolledError());

    const result = await updateMyTrainingApplication('app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 409, body: { success: false } });
  });

  it('maps an edit rate limit to 429', async () => {
    mockUpdateOwned.mockRejectedValue(new TrainingApplicationRateLimitError());

    const result = await updateMyTrainingApplication('app-1', VALID_BODY);

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });
});
