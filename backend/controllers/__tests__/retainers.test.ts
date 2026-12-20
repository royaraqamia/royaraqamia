import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSubmit = vi.fn();
const mockList = vi.fn();
const mockUpdate = vi.fn();
const mockGetOptionalUser = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/retainers', () => ({
  createDefaultRetainerService: () => ({
    submit: mockSubmit,
    submitWithinCeiling: mockSubmit,
    list: mockList,
    update: mockUpdate,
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

import { listRetainers, submitRetainer, updateRetainer } from '@/backend/controllers/retainers';
import {
  RetainerNotFoundError,
  RetainerRateLimitError,
} from '@/backend/services/retainers/retainers-service';

const VALID_BODY = {
  full_name: 'أحمد العلي',
  phone_whatsapp: '+963 968 478 904',
  current_projects: 'متجر إلكترونيّ على ووردبريس، وموقع تعريفيّ لشركة صغيرة.',
  needs: 'صيانة دوريَّة، إصلاح الأعطال، وإضافة ميزات جديدة كلَّ شهر.',
};

const RETAINER = { id: 'ret-1', reference_code: 'RET-2026-A7K2M9QX' };
const ADMIN_IDENTITY = {
  userId: 'admin-1',
  userEmail: 'admin@example.com',
  supabase: {} as never,
};

describe('retainers controller: submitRetainer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });
    mockSubmit.mockResolvedValue(RETAINER);
  });

  it('rejects an invalid body with field errors and never calls the service', async () => {
    const result = await submitRetainer({ ...VALID_BODY, phone_whatsapp: 'nope' }, '1.1.1.1');

    expect(result).toMatchObject({
      status: 400,
      body: { success: false, fieldErrors: { phone_whatsapp: 'رقم واتساب غير صحيح' } },
    });
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('returns the reference code on success', async () => {
    const result = await submitRetainer(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({
      status: 200,
      body: { success: true, referenceCode: 'RET-2026-A7K2M9QX' },
    });
  });

  it('attributes an anonymous submission to no user', async () => {
    await submitRetainer(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: null });
  });

  it('attributes a signed-in submission to the session user', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: { id: 'user-9' }, client: {} });

    await submitRetainer(VALID_BODY, '1.1.1.1');

    expect(mockSubmit).toHaveBeenCalledWith(expect.anything(), { ip: '1.1.1.1', userId: 'user-9' });
  });

  it('maps a rate limit rejection to 429', async () => {
    mockSubmit.mockRejectedValue(new RetainerRateLimitError());

    const result = await submitRetainer(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 429, body: { success: false } });
  });

  it('maps an unexpected failure to 500 without leaking the cause', async () => {
    mockSubmit.mockRejectedValue(new Error('connection reset by peer'));

    const result = await submitRetainer(VALID_BODY, '1.1.1.1');

    expect(result).toMatchObject({ status: 500 });
    expect(JSON.stringify(result)).not.toContain('connection reset');
  });
});

describe('retainers controller: listRetainers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue({ data: [RETAINER], total: 1 });
  });

  it('returns rows for an admin', async () => {
    const result = await listRetainers(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({ status: 200, body: { total: 1 } });
  });

  it('passes a known status filter through', async () => {
    await listRetainers(ADMIN_IDENTITY, 1, 20, 'active');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
  });

  it('drops an unknown status filter instead of failing', async () => {
    await listRetainers(ADMIN_IDENTITY, 1, 20, 'archived');

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ status: undefined }));
  });

  it('passes a trimmed search term through and drops a blank one', async () => {
    await listRetainers(ADMIN_IDENTITY, 1, 20, null, '  RET-2026  ');
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ search: 'RET-2026' }));

    await listRetainers(ADMIN_IDENTITY, 1, 20, null, '   ');
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined }));
  });

  it('clamps a hostile page size', async () => {
    await listRetainers(ADMIN_IDENTITY, 1, 100000);

    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 100 }));
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listRetainers(ADMIN_IDENTITY, 1, 20);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذر تحميل التَّعاقُدات.' },
    });
  });
});

describe('retainers controller: updateRetainer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdate.mockResolvedValue(RETAINER);
  });

  it('rejects an unknown status', async () => {
    const result = await updateRetainer(ADMIN_IDENTITY, 'ret-1', { status: 'archived' });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('rejects a fee the column could not store exactly', async () => {
    const result = await updateRetainer(ADMIN_IDENTITY, 'ret-1', {
      status: 'active',
      monthly_fee_usd: 100.999,
    });

    expect(result).toMatchObject({ status: 400, body: { success: false } });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('accepts a details-only edit that carries no status', async () => {
    const result = await updateRetainer(ADMIN_IDENTITY, 'ret-1', { monthly_fee_usd: 250 });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdate).toHaveBeenCalledWith('ret-1', { monthly_fee_usd: 250 });
  });

  it('returns the updated row and carries the agreed terms through', async () => {
    const result = await updateRetainer(ADMIN_IDENTITY, 'ret-1', {
      status: 'active',
      monthly_fee_usd: 250,
      paid_through: '2026-10-01',
    });

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockUpdate).toHaveBeenCalledWith('ret-1', {
      status: 'active',
      monthly_fee_usd: 250,
      paid_through: '2026-10-01',
    });
  });

  it('maps a missing retainer to 404', async () => {
    mockUpdate.mockRejectedValue(new RetainerNotFoundError());

    const result = await updateRetainer(ADMIN_IDENTITY, 'missing', { status: 'active' });

    expect(result).toMatchObject({ status: 404, body: { success: false } });
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockUpdate.mockRejectedValue(new Error('db down'));

    const result = await updateRetainer(ADMIN_IDENTITY, 'ret-1', { status: 'active' });

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر تحديث التَّعاقُد.' },
    });
  });
});
