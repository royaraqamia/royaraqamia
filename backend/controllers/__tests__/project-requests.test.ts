import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSubmit = vi.fn();
const mockList = vi.fn();
const mockUpdate = vi.fn();
const mockListMine = vi.fn();
const mockUpdateOwned = vi.fn();
const mockGetOptionalUser = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/project-requests', () => ({
  createDefaultProjectRequestService: () => ({
    submit: mockSubmit,
    submitWithinCeiling: mockSubmit,
    list: mockList,
    update: mockUpdate,
    listMine: mockListMine,
    updateOwned: mockUpdateOwned,
  }),
}));

vi.mock('@/backend/middleware/auth-guard', () => ({
  getOptionalUser: () => mockGetOptionalUser(),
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
  listMyProjectRequests,
  listProjectRequests,
  submitProjectRequest,
  updateMyProjectRequest,
  updateProjectRequest,
} from '@/backend/controllers/project-requests';
import {
  ProjectRequestNotFoundError,
  ProjectRequestRateLimitError,
} from '@/backend/services/project-requests/project-requests-service';

const VALID_BODY = {
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  project_type: 'website',
  description: 'أريد متجرًا إلكترونيًّا يعرض المنتجات ويتيح الطَّلب عبر واتساب.',
};

const REQUEST = { id: 'req-1', reference_code: 'PRJ-2026-A7K2M9QX' };

const ADMIN_IDENTITY = {
  userId: 'admin-1',
  userEmail: 'admin@example.com',
  supabase: {} as never,
};
const USER_IDENTITY = {
  userId: 'user-9',
  userEmail: 'user@example.com',
  supabase: {} as never,
};

describe('project requests controller: submitProjectRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });
    mockSubmit.mockResolvedValue(REQUEST);
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await submitProjectRequest({ ...VALID_BODY, phone_whatsapp: 'nope' }, '1.1.1.1');

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, fieldErrors: { phone_whatsapp: 'رقم واتساب غير صحيح' } },
    });
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('returns the reference code on success', async () => {
    const result = await submitProjectRequest(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, referenceCode: 'PRJ-2026-A7K2M9QX' },
    });
  });

  it('attributes an anonymous submission to no user', async () => {
    await submitProjectRequest(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: null });
  });

  it('attributes a signed-in submission to the session user', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: { id: 'user-9' }, client: {} });

    await submitProjectRequest(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: 'user-9' });
  });

  it('maps a rate limit rejection to 429', async () => {
    mockSubmit.mockRejectedValue(new ProjectRequestRateLimitError());

    const result = await submitProjectRequest(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });

  it('maps an unexpected failure to 500 without leaking the cause', async () => {
    mockSubmit.mockRejectedValue(new Error('connection reset by peer'));

    const result = await submitProjectRequest(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 500 });
    expect(JSON.stringify(result)).not.toContain('connection reset');
  });
});

describe('project requests controller: listProjectRequests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({ data: [REQUEST], total: 1 });
  });

  it('returns rows for an admin', async () => {
    const result = await listProjectRequests(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({ status: 200, body: { total: 1 } });
  });

  it('passes a known status filter through', async () => {
    await listProjectRequests(ADMIN_IDENTITY, 1, 20, 'quoted');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: 'quoted' }));
  });

  it('drops an unknown status filter instead of failing', async () => {
    await listProjectRequests(ADMIN_IDENTITY, 1, 20, 'archived');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: undefined }));
  });

  it('passes a trimmed search term through and drops a blank one', async () => {
    await listProjectRequests(ADMIN_IDENTITY, 1, 20, null, '  PRJ-2026  ');
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ search: 'PRJ-2026' }));

    await listProjectRequests(ADMIN_IDENTITY, 1, 20, null, '   ');
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined }));
  });

  it('clamps a hostile page size', async () => {
    await listProjectRequests(ADMIN_IDENTITY, 1, 100000);

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 100 }));
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listProjectRequests(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذر تحميل الطلبات.' },
    });
  });
});

describe('project requests controller: updateProjectRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue(REQUEST);
  });

  it('rejects an unknown status', async () => {
    const result = await updateProjectRequest(ADMIN_IDENTITY, 'req-1', { status: 'archived' });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('returns the updated row', async () => {
    const result = await updateProjectRequest(ADMIN_IDENTITY, 'req-1', { status: 'contacted' });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdate).toHaveBeenCalledWith('req-1', { status: 'contacted' });
  });

  it('maps a missing request to 404', async () => {
    mockUpdate.mockRejectedValue(new ProjectRequestNotFoundError());

    const result = await updateProjectRequest(ADMIN_IDENTITY, 'missing', {
      status: 'contacted',
    });

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    const result = await updateProjectRequest(ADMIN_IDENTITY, 'req-1', { status: 'contacted' });

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر تحديث الطلب.' },
    });
  });
});

describe('project requests controller: listMyProjectRequests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMine.mockResolvedValue([REQUEST]);
  });

  it('reads the requests scoped to the session user', async () => {
    const result = await listMyProjectRequests(USER_IDENTITY);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockListMine).toHaveBeenCalledWith('user-9');
  });
});

describe('project requests controller: updateMyProjectRequest', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateOwned.mockResolvedValue(REQUEST);
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await updateMyProjectRequest(USER_IDENTITY, 'req-1', {
      project_type: 'website',
    });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdateOwned).not.toHaveBeenCalled();
  });

  it('edits the request as the session user', async () => {
    const result = await updateMyProjectRequest(USER_IDENTITY, 'req-1', VALID_BODY);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdateOwned).toHaveBeenCalledWith(
      'user-9',
      'req-1',
      expect.objectContaining({ project_type: 'website' })
    );
  });

  it('maps a request the visitor does not own to 404', async () => {
    mockUpdateOwned.mockRejectedValue(new ProjectRequestNotFoundError());

    const result = await updateMyProjectRequest(USER_IDENTITY, 'req-1', VALID_BODY);

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('maps an edit rate limit to 429', async () => {
    mockUpdateOwned.mockRejectedValue(new ProjectRequestRateLimitError());

    const result = await updateMyProjectRequest(USER_IDENTITY, 'req-1', VALID_BODY);

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });
});
