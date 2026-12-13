import { describe, expect, it } from 'vitest';
import type { McpConnectedApp } from '@/shared/contracts/mcp-connected-apps';
import {
  connectedAppsInitialState,
  connectedAppsReducer,
} from '@/frontend/ui/account/mcp-connected-apps-view.reducer';

const CLAUDE: McpConnectedApp = {
  clientId: 'client-1',
  clientName: 'Claude Code',
  connectedAt: '2026-09-01T10:00:00.000Z',
  lastUsedAt: '2026-10-13T10:00:00.000Z',
};

describe('connectedAppsReducer', () => {
  it('starts idle: the list belongs to the read hook', () => {
    expect(connectedAppsInitialState).toEqual({
      actionError: null,
      target: null,
      isDisconnecting: false,
    });
  });

  it('opens a confirmation, then closes it on cancel', () => {
    const opened = connectedAppsReducer(connectedAppsInitialState, {
      type: 'confirmOpened',
      target: CLAUDE,
    });

    expect(opened.target).toBe(CLAUDE);
    expect(connectedAppsReducer(opened, { type: 'confirmClosed' }).target).toBeNull();
  });

  it('holds the sheet open while disconnecting and names a refusal after it settles', () => {
    const opened = connectedAppsReducer(connectedAppsInitialState, {
      type: 'confirmOpened',
      target: 'all',
    });
    const busy = connectedAppsReducer(opened, { type: 'disconnectStarted' });

    expect(busy.isDisconnecting).toBe(true);
    expect(busy.actionError).toBeNull();

    const settled = connectedAppsReducer(busy, { type: 'disconnectSettled' });
    expect(settled.isDisconnecting).toBe(false);
    expect(settled.target).toBeNull();

    const failed = connectedAppsReducer(settled, {
      type: 'disconnectFailed',
      error: 'الخدمة غير متاحة',
    });
    expect(failed.actionError).toBe('الخدمة غير متاحة');
  });
});
