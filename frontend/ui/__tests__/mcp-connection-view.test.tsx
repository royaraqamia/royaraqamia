import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getMcpConnection: vi.fn(),
  startMcpConnection: vi.fn(),
  updateMcpConnection: vi.fn(),
  disconnectMcpConnection: vi.fn(),
  setMcpConnectionTool: vi.fn(),
  replaceMcpConnectionKey: vi.fn(),
}));

vi.mock('@/frontend/api/mcp-connections', () => mocks);
vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: { id: 'user-1' }, isLoading: false }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { McpConnectionView } from '../mcp/connection-view';
import { MCP_CONNECTION_COPY } from '../mcp/connection-copy';
import { clearMemoryCache } from '@/frontend/state/cached-read/memory';

/**
 * The one repair a dead grant has (#1227): the apps screen says «أعد الربط» and
 * the button starts the same consent flow again, on the connection the member
 * already holds — so a cap is not the reason they cannot reconnect.
 */

const DEAD_GRANT = {
  id: 'connection-1',
  registryName: 'io.example/notion',
  displayName: 'Notion',
  enabled: true,
  permissionLevel: 'ask',
  authMode: 'oauth',
  status: 'needs_reauth',
  toolCount: 0,
  connectedAt: '2026-11-21T10:00:00.000Z',
  lastUsedAt: null,
  lastError: 'انتهت صلاحية الوصول إلى التطبيق.',
  scopes: [],
  tools: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  clearMemoryCache();
  window.localStorage.clear();
  mocks.getMcpConnection.mockResolvedValue(DEAD_GRANT);
  mocks.startMcpConnection.mockResolvedValue({
    kind: 'authorize',
    authorizeUrl: 'https://auth.example/authorize?state=abc',
  });
});

afterEach(cleanup);

describe('a connection whose grant expired', () => {
  it('says so, and starts the consent flow again in one click', async () => {
    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    expect(
      await screen.findByText(
        'انتهت صلاحية الوصول إلى التطبيق. أعد الربط ليستمر الوصول إلى أدواته.'
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'أعد الربط' }));

    // The same connection, not a second one: `start` finds the live row and
    // reuses its slot.
    expect(mocks.startMcpConnection).toHaveBeenCalledWith('io.example/notion');
  });

  it('draws no second reconnect control while the grant is dead', async () => {
    mocks.getMcpConnection.mockResolvedValue({ ...DEAD_GRANT, status: 'active', lastError: null });

    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    await screen.findByRole('heading', { level: 1 });
    // One repair per state: a well connection widens, it does not "reconnect".
    expect(screen.queryByRole('button', { name: 'أعد الربط' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'توسيع الصلاحيات' })).toBeInTheDocument();
  });
});

describe('the grant a connection was given (#1230)', () => {
  const NARROW = {
    ...DEAD_GRANT,
    status: 'active' as const,
    lastError: null,
    scopes: ['database:read', 'projects:read'],
  };

  it('paints a cached connection but holds every mutation until fresh state answers', async () => {
    const active = {
      ...NARROW,
      toolCount: 1,
      tools: [
        { name: 'search_ads', description: null, readOnly: true, enabled: true, stale: false },
      ],
    };
    mocks.getMcpConnection.mockResolvedValueOnce(active);
    const first = render(<McpConnectionView connectionId="connection-1" connected={false} />);
    await screen.findByRole('switch', { name: 'Notion' });
    expect(
      screen.getByRole('button', { name: MCP_CONNECTION_COPY.detailDisconnect })
    ).toBeEnabled();
    expect(screen.getByRole('switch', { name: 'search_ads' })).toBeEnabled();
    first.unmount();

    let resolveFresh: (value: unknown) => void = () => {};
    const fresh = new Promise((resolve) => {
      resolveFresh = resolve;
    });
    mocks.getMcpConnection.mockReturnValue(fresh);

    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    expect(await screen.findByRole('switch', { name: 'Notion' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'search_ads' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: MCP_CONNECTION_COPY.detailDisconnect })
    ).toBeDisabled();
    expect(screen.getAllByRole('radio').every((radio) => radio.hasAttribute('disabled'))).toBe(
      true
    );

    await act(async () => resolveFresh(active));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: MCP_CONNECTION_COPY.detailDisconnect })
      ).toBeEnabled()
    );
    expect(screen.getByRole('switch', { name: 'Notion' })).toBeEnabled();
    expect(screen.getByRole('switch', { name: 'search_ads' })).toBeEnabled();
  });

  it('draws the permissions the provider issued, as it named them', async () => {
    mocks.getMcpConnection.mockResolvedValue(NARROW);

    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    expect(await screen.findByText('database:read')).toBeInTheDocument();
    expect(screen.getByText('projects:read')).toBeInTheDocument();
  });

  it('shows the refusal the app answered, and offers the wider consent beside it', async () => {
    mocks.getMcpConnection.mockResolvedValue({
      ...NARROW,
      lastError: 'هذا التطبيق يحتاج صلاحية «database:write» لأداء هذه العملية، ولم تُمنح عند الربط.',
    });

    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    expect(
      await screen.findByText(
        'هذا التطبيق يحتاج صلاحية «database:write» لأداء هذه العملية، ولم تُمنح عند الربط.'
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'توسيع الصلاحيات' }));

    expect(mocks.startMcpConnection).toHaveBeenCalledWith('io.example/notion');
  });

  it('says the grant is unread rather than drawing an empty list as a fact', async () => {
    mocks.getMcpConnection.mockResolvedValue({ ...NARROW, scopes: [] });

    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    expect(
      await screen.findByText('لم نسجّل صلاحيات هذا الربط. أعد الربط لتُقرأ من التطبيق.')
    ).toBeInTheDocument();
  });
});

/**
 * #2453: the switches answered to «مُفعَّل» / «مُفعَّلَة» / «مُتوقِّفَة» — the state
 * `aria-checked` already exposes — so a screen-reader user heard one of two words
 * for every row and a voice-control user could name none of them.
 */
describe('the control names its row (#2453)', () => {
  const TOOLS = [
    {
      name: 'search_ads',
      description: 'Read competitor adverts',
      readOnly: true,
      enabled: true,
      stale: false,
    },
    {
      name: 'create_advert',
      description: null,
      readOnly: false,
      enabled: false,
      stale: false,
    },
    {
      name: 'list_campaigns',
      description: 'List campaigns',
      readOnly: true,
      enabled: true,
      stale: false,
    },
  ];

  beforeEach(() => {
    mocks.getMcpConnection.mockResolvedValue({
      ...DEAD_GRANT,
      status: 'active',
      lastError: null,
      toolCount: TOOLS.length,
      tools: TOOLS,
    });
  });

  it('names every tool switch after its tool, and by no other name', async () => {
    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    await screen.findByRole('heading', { level: 1 });

    for (const tool of TOOLS) {
      expect(screen.getAllByRole('switch', { name: tool.name })).toHaveLength(1);
    }

    // The state is `aria-checked`; it is not the name, alone or appended.
    expect(screen.queryByRole('switch', { name: MCP_CONNECTION_COPY.toolEnabled })).toBeNull();
    expect(screen.queryByRole('switch', { name: MCP_CONNECTION_COPY.toolDisabled })).toBeNull();
    expect(screen.getByRole('switch', { name: 'search_ads' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    // The visible label is still the tool's own name, not a copy of it.
    expect(screen.getByText('search_ads')).toBeInTheDocument();
  });

  it('names the connection switch after the connection, not its state', async () => {
    render(<McpConnectionView connectionId="connection-1" connected={false} />);

    await screen.findByRole('heading', { level: 1 });

    expect(screen.getByRole('switch', { name: 'Notion' })).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.queryByRole('switch', { name: MCP_CONNECTION_COPY.connectionEnabled })
    ).toBeNull();
  });
});
