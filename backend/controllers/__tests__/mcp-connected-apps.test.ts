import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockList = vi.fn();
const mockDisconnect = vi.fn();
const mockDisconnectAll = vi.fn();

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

vi.mock('@/backend/config/mcp', () => ({
  createDefaultMcpConnectedAppService: () => ({
    list: mockList,
    disconnect: mockDisconnect,
    disconnectAll: mockDisconnectAll,
  }),
}));

import {
  disconnectAllMcpConnectedApps,
  disconnectMcpConnectedApp,
  listMcpConnectedApps,
} from '@/backend/controllers/mcp-connected-apps';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';

const SAME_ORIGIN = new Headers({ 'sec-fetch-site': 'same-origin' });
const CROSS_SITE = new Headers({ 'sec-fetch-site': 'cross-site' });

const IDENTITY = {
  userId: 'user-1',
  userEmail: 'user@example.com',
  supabase: {},
} as unknown as SessionIdentity;

const CONNECTED_APPS = [
  {
    clientId: 'client-1',
    clientName: 'Claude Code',
    connectedAt: '2026-09-01T10:00:00.000Z',
    lastUsedAt: null,
  },
];

describe('mcp-connected-apps controller: listMcpConnectedApps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue(CONNECTED_APPS);
  });

  it('returns the signed-in user’s grants', async () => {
    const result = await listMcpConnectedApps(IDENTITY);

    expect(result).toMatchObject({ status: 200, body: { success: true, data: CONNECTED_APPS } });
    expect(mockList).toHaveBeenCalledWith('user-1');
  });

  it('answers a readable 500 on a genuine failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    const result = await listMcpConnectedApps(IDENTITY);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر تحميل التَّطبيقات المتَّصلة.' },
    });
  });
});

describe('mcp-connected-apps controller: disconnectMcpConnectedApp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDisconnect.mockResolvedValue(undefined);
  });

  it('disconnects the addressed client for the session user', async () => {
    const result = await disconnectMcpConnectedApp(IDENTITY, 'client-1', SAME_ORIGIN);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockDisconnect).toHaveBeenCalledWith('user-1', 'client-1');
  });

  it('refuses a cross-site request before touching the grant', async () => {
    const result = await disconnectMcpConnectedApp(IDENTITY, 'client-1', CROSS_SITE);

    expect(result).toMatchObject({
      status: 403,
      body: { success: false, error: 'طلب غير مسموح' },
    });
    expect(mockDisconnect).not.toHaveBeenCalled();
  });

  it('reports a failure instead of a silent success', async () => {
    mockDisconnect.mockRejectedValue(new Error('shred failed'));

    const result = await disconnectMcpConnectedApp(IDENTITY, 'client-1', SAME_ORIGIN);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر فصل التَّطبيق.' },
    });
  });
});

describe('mcp-connected-apps controller: disconnectAllMcpConnectedApps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDisconnectAll.mockResolvedValue(undefined);
  });

  it('disconnects every client the session user has', async () => {
    const result = await disconnectAllMcpConnectedApps(IDENTITY, SAME_ORIGIN);

    expect(result).toMatchObject({ status: 200, body: { success: true } });
    expect(mockDisconnectAll).toHaveBeenCalledWith('user-1');
  });

  it('refuses a cross-site request', async () => {
    const result = await disconnectAllMcpConnectedApps(IDENTITY, CROSS_SITE);

    expect(result).toMatchObject({ status: 403 });
    expect(mockDisconnectAll).not.toHaveBeenCalled();
  });

  it('reports a failure instead of a silent success', async () => {
    mockDisconnectAll.mockRejectedValue(new Error('shred failed'));

    const result = await disconnectAllMcpConnectedApps(IDENTITY, SAME_ORIGIN);

    expect(result).toMatchObject({
      status: 500,
      body: { success: false, error: 'تعذّر فصل التَّطبيقات.' },
    });
  });
});
