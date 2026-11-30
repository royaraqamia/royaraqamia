import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  admin: 'yes' as 'yes' | 'no' | 'out',
  snapshot: vi.fn(),
  setPaused: vi.fn(),
  revokeGrant: vi.fn(),
}));

vi.mock('@/backend/config/agent-console', () => ({
  createAgentConsoleService: () => ({
    snapshot: state.snapshot,
    setPaused: state.setPaused,
    revokeGrant: state.revokeGrant,
  }),
}));

vi.mock('@/backend/config/identity', async () => {
  const { identityDouble } = await import('@/backend/identity/__tests__/test-double');
  const admin = () => {
    if (state.admin === 'out') return Promise.resolve({ kind: 'anonymous' } as const);
    if (state.admin === 'no') return Promise.resolve({ kind: 'forbidden' } as const);
    return Promise.resolve({
      kind: 'admin' as const,
      identity: { user: { id: 'admin-1', email: 'admin@example.com' } as never, client: {} },
    });
  };
  return identityDouble({ session: async () => ({ user: null, client: null }), admin });
});

import {
  readAgentConsole,
  revokeAgentConsoleGrant,
  setAgentConsolePause,
} from '@/backend/controllers/agent-console-admin';

const GRANT = '00000000-0000-4000-8000-000000000001';
const SNAPSHOT = {
  generatedAt: '2026-11-30T08:00:00.000Z',
  paused: false,
  counts: {
    turns: 0,
    failedTurns: 0,
    turnsInFlight: 0,
    actions: 0,
    liveGrants: 0,
    revokedGrants: 0,
    tasks: 0,
    runningTasks: 0,
    memories: 0,
    tokensToday: 0,
    toolCallsToday: 0,
    remoteCallsToday: 0,
  },
  failedTurns: [],
  inFlightTurns: [],
  runs: [],
  actions: [],
  grants: [],
  tasks: [],
  members: [],
};

beforeEach(() => {
  state.admin = 'yes';
  vi.clearAllMocks();
  state.snapshot.mockResolvedValue(SNAPSHOT);
  state.setPaused.mockResolvedValue(undefined);
  state.revokeGrant.mockResolvedValue(undefined);
});

describe('agent console admin controller', () => {
  it('answers 401 and 403 without touching the service', async () => {
    state.admin = 'out';
    expect((await readAgentConsole()).status).toBe(401);
    expect((await setAgentConsolePause({ paused: true })).status).toBe(401);
    expect((await revokeAgentConsoleGrant(GRANT)).status).toBe(401);

    state.admin = 'no';
    expect((await readAgentConsole()).status).toBe(403);
    expect((await setAgentConsolePause({ paused: true })).status).toBe(403);
    expect((await revokeAgentConsoleGrant(GRANT)).status).toBe(403);

    expect(state.snapshot).not.toHaveBeenCalled();
    expect(state.setPaused).not.toHaveBeenCalled();
    expect(state.revokeGrant).not.toHaveBeenCalled();
  });

  it('reads the snapshot for an admin', async () => {
    const result = await readAgentConsole({ limit: '10' });

    expect(result.status).toBe(200);
    expect(state.snapshot).toHaveBeenCalledWith(10);
  });

  it('refuses a malformed switch body before writing', async () => {
    expect((await setAgentConsolePause({ paused: 'yes' })).status).toBe(500);
    expect(state.setPaused).not.toHaveBeenCalled();
  });

  it('toggles the deployment switch and revokes one grant', async () => {
    expect((await setAgentConsolePause({ paused: true })).status).toBe(200);
    expect(state.setPaused).toHaveBeenCalledWith(true);

    expect((await revokeAgentConsoleGrant(GRANT)).status).toBe(200);
    expect(state.revokeGrant).toHaveBeenCalledWith(GRANT);
  });

  it('refuses a grant target that is not an id', async () => {
    expect((await revokeAgentConsoleGrant('not-an-id')).status).toBe(500);
    expect(state.revokeGrant).not.toHaveBeenCalled();
  });
});
