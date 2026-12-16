import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react';

import { clearMemoryCache } from '@/frontend/state/cached-read/memory';
import { ApiError } from '@/frontend/transport/http';

const mocks = vi.hoisted(() => ({
  getMcpConnectedApps: vi.fn(),
  disconnectMcpConnectedApp: vi.fn(),
  disconnectAllMcpConnectedApps: vi.fn(),
}));

vi.mock('@/frontend/api/mcp-connected-apps', () => mocks);

const session = vi.hoisted(() => ({
  useSession: vi.fn(),
}));

vi.mock('@/frontend/state/session-provider', () => session);

import { McpConnectedAppsView } from '../mcp-connected-apps-view';

const CLAUDE = {
  clientId: 'client-1',
  clientName: 'Claude Code',
  connectedAt: '2026-09-01T10:00:00.000Z',
  lastUsedAt: '2026-10-13T10:00:00.000Z',
};

const OPENCODE = {
  clientId: 'client-2',
  clientName: 'OpenCode',
  connectedAt: '2026-10-01T10:00:00.000Z',
  lastUsedAt: null,
};

/* Radix dialog measures with ResizeObserver; jsdom does not ship it. */
beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  clearMemoryCache();
  window.localStorage.clear();
  mocks.getMcpConnectedApps.mockResolvedValue([CLAUDE, OPENCODE]);
  mocks.disconnectMcpConnectedApp.mockResolvedValue({ success: true });
  mocks.disconnectAllMcpConnectedApps.mockResolvedValue({ success: true });
  session.useSession.mockReturnValue({ user: { id: 'user-1' }, isLoading: false });
});

afterEach(cleanup);

describe('McpConnectedAppsView', () => {
  it('points a guest at sign-in without reading the list', async () => {
    session.useSession.mockReturnValue({ user: null, isLoading: false });
    render(<McpConnectedAppsView />);

    expect(await screen.findByText('سجِّل الدُّخول لترى التَّطبيقات المتَّصلة')).toBeInTheDocument();
    expect(
      screen.getByText('التَّطبيقات التي تربطها بحسابك تظهر هنا، ومعها آخر استخدام لكلٍّ منها.')
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      '/auth/login?redirect=%2Fmcp%2Fapps%3Ftab%3Dinbound'
    );
    expect(mocks.getMcpConnectedApps).not.toHaveBeenCalled();
  });

  it('holds the skeleton while the session is still being read', () => {
    session.useSession.mockReturnValue({ user: { id: 'user-1' }, isLoading: true });
    render(<McpConnectedAppsView />);

    expect(screen.getByLabelText('جاري التَّحميل...')).toBeInTheDocument();
    expect(mocks.getMcpConnectedApps).not.toHaveBeenCalled();
  });

  it('lists the connected clients with their activity', async () => {
    render(<McpConnectedAppsView />);

    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('OpenCode')).toBeInTheDocument();

    const activity = screen.getAllByText(/آخر استخدام:/);
    expect(activity).toHaveLength(2);
    expect(activity[0]).not.toHaveTextContent('لم يُستخدم بعد');
    expect(activity[1]).toHaveTextContent('لم يُستخدم بعد');
    expect(screen.getByRole('button', { name: 'فصل كل التَّطبيقات' })).toBeInTheDocument();
  });

  it('paints the cached list but holds disconnect controls until the fresh answer', async () => {
    mocks.getMcpConnectedApps.mockResolvedValueOnce([CLAUDE]);
    const first = render(<McpConnectedAppsView />);
    await screen.findByText('Claude Code');
    expect(screen.getByRole('button', { name: 'فصل Claude Code' })).toBeEnabled();
    first.unmount();

    let resolveFresh: (value: unknown) => void = () => {};
    const fresh = new Promise((resolve) => {
      resolveFresh = resolve;
    });
    mocks.getMcpConnectedApps.mockReturnValue(fresh);

    render(<McpConnectedAppsView />);

    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'فصل Claude Code' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'فصل كل التَّطبيقات' })).toBeDisabled();

    await act(async () => resolveFresh([CLAUDE, OPENCODE]));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'فصل Claude Code' })).toBeEnabled()
    );
    expect(screen.getByRole('button', { name: 'فصل كل التَّطبيقات' })).toBeEnabled();
  });

  it('falls back to a generic name for an unnamed client', async () => {
    mocks.getMcpConnectedApps.mockResolvedValue([{ ...CLAUDE, clientName: null }]);

    render(<McpConnectedAppsView />);

    expect(await screen.findByText('تطبيق MCP')).toBeInTheDocument();
  });

  it('shows an empty state that points at the MCP guide', async () => {
    mocks.getMcpConnectedApps.mockResolvedValue([]);

    render(<McpConnectedAppsView />);

    expect(await screen.findByText('لا توجد تطبيقات متَّصلة')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ربط تطبيق جديد/ })).toHaveAttribute(
      'href',
      '/mcp/guide'
    );
    expect(screen.queryByRole('button', { name: 'فصل كل التَّطبيقات' })).not.toBeInTheDocument();
  });

  it('disconnects one client only after the user confirms', async () => {
    render(<McpConnectedAppsView />);

    fireEvent.click(await screen.findByRole('button', { name: 'فصل Claude Code' }));
    expect(mocks.disconnectMcpConnectedApp).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'فصل' }));

    await waitFor(() => expect(mocks.disconnectMcpConnectedApp).toHaveBeenCalledWith('client-1'));
    expect(mocks.disconnectAllMcpConnectedApps).not.toHaveBeenCalled();
    // The server accepted, so the row leaves the copy on screen without a
    // second read (ADR-0268: a write's answer is the new copy).
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'فصل Claude Code' })).toBeNull()
    );
    expect(mocks.getMcpConnectedApps).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed disconnect instead of pretending it worked', async () => {
    mocks.disconnectMcpConnectedApp.mockResolvedValue({
      success: false,
      error: 'الخدمة غير متاحة',
    });
    render(<McpConnectedAppsView />);

    fireEvent.click(await screen.findByRole('button', { name: 'فصل Claude Code' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'فصل' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('الخدمة غير متاحة');
    expect(mocks.getMcpConnectedApps).toHaveBeenCalledTimes(1);
  });

  it('disconnects every client when that is confirmed', async () => {
    render(<McpConnectedAppsView />);

    fireEvent.click(await screen.findByRole('button', { name: 'فصل كل التَّطبيقات' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'فصل الكل' }));

    await waitFor(() => expect(mocks.disconnectAllMcpConnectedApps).toHaveBeenCalled());
    expect(mocks.disconnectMcpConnectedApp).not.toHaveBeenCalled();
  });

  it('offers a retry when the list cannot be read', async () => {
    mocks.getMcpConnectedApps.mockRejectedValue(new Error('غير مصرح'));
    render(<McpConnectedAppsView />);

    expect(await screen.findByText('تعذّر تحميل التَّطبيقات المتَّصلة.')).toBeInTheDocument();

    mocks.getMcpConnectedApps.mockResolvedValue([CLAUDE]);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
  });

  it('names the connection when the request never reached the server', async () => {
    mocks.getMcpConnectedApps.mockRejectedValue(
      new ApiError('تعذّر الاتصال بالخادم. تحقّق من اتصالك ثم أعد المحاولة.')
    );
    render(<McpConnectedAppsView />);

    const state = await screen.findByText('يتطلَّب الاتصال بالإنترنت');
    expect(state).toBeInTheDocument();
    expect(screen.getByText(/تعذّر تحميل التَّطبيقات المتَّصلة/)).toBeInTheDocument();

    mocks.getMcpConnectedApps.mockResolvedValue([CLAUDE]);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
  });
});
