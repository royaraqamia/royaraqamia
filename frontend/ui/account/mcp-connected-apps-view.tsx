'use client';

import { useCallback, useReducer } from 'react';
import Link from 'next/link';
import { Plug, Plus, RefreshCw, Unplug } from 'lucide-react';

import { MCP_CONNECTED_APPS_COPY } from './mcp-connected-apps-copy';

import type { McpConnectedApp } from '@/shared/contracts/mcp-connected-apps';
import {
  disconnectAllMcpConnectedApps,
  disconnectMcpConnectedApp,
  getMcpConnectedApps,
} from '@/frontend/api/mcp-connected-apps';
import { formatHijriDate, timeAgoParts } from '@/frontend/shared/format';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { LockedCard } from '@/frontend/ui/shared/locked-card';
import { NeedsConnection } from '@/frontend/ui/shared/needs-connection';
import { ApiError } from '@/frontend/transport/http';
import { useSession } from '@/frontend/state/session-provider';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { connectedAppsInitialState, connectedAppsReducer } from './mcp-connected-apps-view.reducer';

/**
 * "Last used" in this surface's own words (ADR-0104): the formatter answers a
 * unit and a count, and the sentence is the generated copy's, so the app renders
 * the same one from the same source.
 */
export function timeAgoLabel(dateStr: string): string {
  const parts = timeAgoParts(dateStr);

  switch (parts.unit) {
    case 'now':
      return MCP_CONNECTED_APPS_COPY.agoNow;
    case 'minutes':
      return MCP_CONNECTED_APPS_COPY.agoMinutes.replace('{count}', String(parts.count));
    case 'hours':
      return MCP_CONNECTED_APPS_COPY.agoHours.replace('{count}', String(parts.count));
    case 'days':
      return MCP_CONNECTED_APPS_COPY.agoDays.replace('{count}', String(parts.count));
    case 'weeks':
      return MCP_CONNECTED_APPS_COPY.agoWeeks.replace('{count}', String(parts.count));
    case 'date':
      return formatHijriDate(dateStr);
  }
}

/** The name a row shows: the client's own, or the generic one for a nameless client. */
export function connectedAppName(connectedApp: McpConnectedApp): string {
  return connectedApp.clientName ?? MCP_CONNECTED_APPS_COPY.appName;
}

/**
 * The MCP clients connected to the signed-in account.
 *
 * The list is read from the server rather than filtered locally, because the
 * server is the record of what is still live: a revocation that half-succeeded
 * must not look complete because the client removed the row optimistically.
 *
 * The page under this view is a data-free shell the worker may cache (#448), so
 * the guard lives here — the session provider answers network failure as "never
 * a logout", and a guest is pointed at sign-in in place. The read runs on the
 * never-cache `/api/me` prefix, which is what keeps an offline visit honest:
 * the shared needs-connection state instead of the list's stale look-alike.
 *
 * The page's heading lives here rather than in `page.tsx` so the app's screen can
 * draw the same sentence from the same generated copy (ADR-0098).
 */
export function McpConnectedAppsView({
  heading = true,
  query = '',
}: { heading?: boolean; query?: string } = {}) {
  return (
    <div className="space-y-6">
      {heading && (
        <header data-visual="connected-title" className="mb-10 text-center">
          <SectionTitle as="h1">
            <SectionTitleHighlight>{MCP_CONNECTED_APPS_COPY.pageTitle}</SectionTitleHighlight>
          </SectionTitle>
        </header>
      )}

      <ConnectedAppsBody query={query} />
    </div>
  );
}

function ConnectedAppsBody({ query }: { query: string }) {
  const { user, isLoading } = useSession();
  const { identity } = useLocalIdentity();
  const connectedAppsRead = useCachedRead<McpConnectedApp[]>({
    identity,
    key: 'mcp:connected-apps',
    read: () => getMcpConnectedApps(),
    enabled: Boolean(user) && !isLoading,
    sensitive: true,
    revalidateOn: ['mount', 'focus'],
  });
  const connectedApps = connectedAppsRead.data;
  const loadFailed = connectedAppsRead.failed;
  const loadOffline =
    connectedAppsRead.error instanceof ApiError && connectedAppsRead.error.isNetworkError;
  // A destructive disconnect is authorized by a fresh answer, never by the
  // device copy painted before revalidation settles (ADR-0268, #2409).
  const actionsVerified = connectedAppsRead.isFresh && !connectedAppsRead.isRefreshing;
  const [{ actionError, target, isDisconnecting }, dispatch] = useReducer(
    connectedAppsReducer,
    connectedAppsInitialState
  );

  const load = useCallback(async () => {
    await connectedAppsRead.refresh();
  }, [connectedAppsRead]);

  const confirmDisconnect = async () => {
    if (!target || !actionsVerified) return;

    dispatch({ type: 'disconnectStarted' });

    const result =
      target === 'all'
        ? await disconnectAllMcpConnectedApps()
        : await disconnectMcpConnectedApp(target.clientId);

    dispatch({ type: 'disconnectSettled' });

    if (!result.success) {
      dispatch({
        type: 'disconnectFailed',
        error: result.error ?? MCP_CONNECTED_APPS_COPY.disconnectFailed,
      });
      return;
    }

    // The server accepted, so the new copy is known: drop the row here rather
    // than spending a request to be told the same thing (ADR-0268).
    connectedAppsRead.setData((current) =>
      target === 'all' ? [] : current.filter((app) => app.clientId !== target.clientId)
    );
  };

  if (isLoading) {
    return (
      <div
        className="space-y-2.5"
        aria-busy="true"
        aria-label={MCP_CONNECTED_APPS_COPY.loadingLabel}
      >
        <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
        <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      </div>
    );
  }

  if (!user)
    return (
      <LockedCard
        title={MCP_CONNECTED_APPS_COPY.signInTitle}
        body={MCP_CONNECTED_APPS_COPY.signInBody}
        href={`/auth/login?redirect=${encodeURIComponent('/mcp/apps?tab=inbound')}`}
        ctaLabel={MCP_CONNECTED_APPS_COPY.signIn}
        visual="connected-cta"
      />
    );

  if (loadFailed) {
    if (loadOffline) {
      return (
        <NeedsConnection message={MCP_CONNECTED_APPS_COPY.offline} onRetry={() => void load()} />
      );
    }

    return (
      <div className="space-y-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center">
        <p className="max-sm:text-sm font-bold text-destructive sm:text-base">
          {MCP_CONNECTED_APPS_COPY.failed}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          <span>{MCP_CONNECTED_APPS_COPY.retry}</span>
        </button>
      </div>
    );
  }

  if (connectedApps === null) {
    return (
      <div
        className="space-y-2.5"
        aria-busy="true"
        aria-label={MCP_CONNECTED_APPS_COPY.loadingLabel}
      >
        <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
        <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      </div>
    );
  }

  const hasConnectedApps = connectedApps.length > 0;
  const term = query.trim();
  const visible = term
    ? connectedApps.filter((connectedApp) => connectedAppName(connectedApp).includes(term))
    : connectedApps;
  const hasMatches = visible.length > 0;

  return (
    <div className="space-y-4">
      {actionError && (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-bold text-destructive"
        >
          {actionError}
        </p>
      )}

      {hasConnectedApps ? (
        hasMatches ? (
          <>
            <ul className="space-y-2.5">
              {visible.map((connectedApp) => (
                <li
                  key={connectedApp.clientId}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border/50 bg-card/60 px-4 py-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Plug aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                    <div className="min-w-0 space-y-1">
                      <p className="truncate max-sm:text-sm font-bold text-foreground sm:text-base">
                        {connectedAppName(connectedApp)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <span>
                          {MCP_CONNECTED_APPS_COPY.lastUsed}{' '}
                          {connectedApp.lastUsedAt
                            ? timeAgoLabel(connectedApp.lastUsedAt)
                            : MCP_CONNECTED_APPS_COPY.neverUsed}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          {MCP_CONNECTED_APPS_COPY.connectedSince.replace(
                            '{date}',
                            formatHijriDate(connectedApp.connectedAt)
                          )}
                        </span>
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'confirmOpened', target: connectedApp })}
                    disabled={!actionsVerified}
                    aria-label={MCP_CONNECTED_APPS_COPY.disconnectAria.replace(
                      '{name}',
                      connectedAppName(connectedApp)
                    )}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2 max-sm:text-xs font-bold text-destructive/90 transition-safe duration-150 ease-out hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/30 sm:text-sm"
                  >
                    <Unplug aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>{MCP_CONNECTED_APPS_COPY.disconnect}</span>
                  </button>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => dispatch({ type: 'confirmOpened', target: 'all' })}
              disabled={!actionsVerified}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm font-bold text-destructive/90 transition-safe duration-150 ease-out hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/30"
            >
              <Unplug aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{MCP_CONNECTED_APPS_COPY.disconnectAll}</span>
            </button>
          </>
        ) : (
          <p className="rounded-2xl border border-border/50 bg-card/60 px-4 py-8 text-center text-sm text-muted-foreground">
            {MCP_CONNECTED_APPS_COPY.searchEmptyInbound}
          </p>
        )
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/50 bg-card/60 p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-border/40 bg-muted/60 text-muted-foreground/80 shadow-inner">
            <Plug aria-hidden="true" size={24} />
          </div>
          <div className="space-y-1">
            <p className="max-sm:text-base font-bold text-foreground sm:text-lg">
              {MCP_CONNECTED_APPS_COPY.emptyTitle}
            </p>
            <p className="max-sm:text-xs text-muted-foreground sm:text-sm">
              {MCP_CONNECTED_APPS_COPY.emptyBody}
            </p>
          </div>
        </div>
      )}

      <Link
        href="/mcp/guide"
        className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-border/50 bg-card/60 px-4 py-3 text-sm font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
      >
        <Plus aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
        <span>{MCP_CONNECTED_APPS_COPY.connectNew}</span>
      </Link>

      {/* The assistant's per-tool trust left this view (ADR-0224): trust is
          granted in the conversation and revoked on `/assistant`, so this list
          stays about apps that may call the member. */}

      <ConfirmDialog
        open={target !== null}
        title={
          target === 'all'
            ? MCP_CONNECTED_APPS_COPY.confirmDisconnectAllTitle
            : MCP_CONNECTED_APPS_COPY.confirmDisconnectTitle
        }
        message={
          target === 'all'
            ? MCP_CONNECTED_APPS_COPY.confirmDisconnectAllMessage
            : MCP_CONNECTED_APPS_COPY.confirmDisconnectMessage.replace(
                '{name}',
                target ? connectedAppName(target) : MCP_CONNECTED_APPS_COPY.appName
              )
        }
        confirmLabel={
          target === 'all'
            ? MCP_CONNECTED_APPS_COPY.confirmDisconnectAll
            : MCP_CONNECTED_APPS_COPY.confirmDisconnect
        }
        cancelLabel={MCP_CONNECTED_APPS_COPY.cancel}
        onConfirm={() => void confirmDisconnect()}
        onCancel={() => {
          if (!isDisconnecting) dispatch({ type: 'confirmClosed' });
        }}
        isConfirming={isDisconnecting}
        icon={Unplug}
      />
    </div>
  );
}
