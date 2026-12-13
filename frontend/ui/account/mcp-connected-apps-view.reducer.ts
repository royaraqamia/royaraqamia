import type { McpConnectedApp } from '@/shared/contracts/mcp-connected-apps';

/** What a confirmed disconnect is aimed at: one client, or every client. */
export type DisconnectTarget = McpConnectedApp | 'all' | null;

/**
 * The connected-apps view draws a cached list and confirms one disconnect. The
 * list itself is the read hook's (`useCachedRead`, ADR-0268), so this state
 * keeps only what the confirm flow owns: the target, the busy flag and the
 * action error.
 */
export interface ConnectedAppsState {
  actionError: string | null;
  target: DisconnectTarget;
  isDisconnecting: boolean;
}

export type ConnectedAppsAction =
  | { type: 'confirmOpened'; target: Exclude<DisconnectTarget, null> }
  | { type: 'confirmClosed' }
  | { type: 'disconnectStarted' }
  | { type: 'disconnectSettled' }
  | { type: 'disconnectFailed'; error: string };

export const connectedAppsInitialState: ConnectedAppsState = {
  actionError: null,
  target: null,
  isDisconnecting: false,
};

export function connectedAppsReducer(
  state: ConnectedAppsState,
  action: ConnectedAppsAction
): ConnectedAppsState {
  switch (action.type) {
    case 'confirmOpened':
      return { ...state, target: action.target };

    case 'confirmClosed':
      return state.target === null ? state : { ...state, target: null };

    case 'disconnectStarted':
      return { ...state, isDisconnecting: true, actionError: null };

    // The sheet closes however the request answered; a refusal is named after.
    case 'disconnectSettled':
      return { ...state, isDisconnecting: false, target: null };

    case 'disconnectFailed':
      return { ...state, actionError: action.error };
  }
}
