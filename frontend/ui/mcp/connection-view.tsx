'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, Loader2, RefreshCw, Unplug } from 'lucide-react';

import { MCP_STORE_COPY } from '@/frontend/ui/apps/store-copy';
import { EmptyCard } from '@/frontend/ui/shared/empty-card';
import { MCP_CONNECTION_COPY } from './connection-copy';

import {
  MCP_PERMISSION_LEVELS,
  type McpConnectionDetail,
  type McpConnectionTool,
  type McpPermissionLevel,
} from '@/shared/contracts/mcp-marketplace';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { NeedsConnection } from '@/frontend/ui/shared/needs-connection';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { useSession } from '@/frontend/state/session-provider';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import {
  disconnectMcpConnection,
  getMcpConnection,
  replaceMcpConnectionKey,
  setMcpConnectionTool,
  startMcpConnection,
  updateMcpConnection,
} from '@/frontend/api/mcp-connections';
import { ApiError } from '@/frontend/transport/http';

/**
 * The post-connect screen: what a connection can reach and what it may do
 * (ADR-0155, phase 3 / #1224).
 *
 * The screen exists so the member sees what "on" means at the moment they can
 * still change it: every tool the server advertised, which ones write, each
 * switch, the connection's permission level, and «افصل». A connection is usable
 * the moment it is made — these are limits, not a second confirmation.
 *
 * A tool the server stopped advertising is drawn as stale rather than dropped,
 * so the member's switch survives a server's bad day and the screen can say the
 * list changed since connect.
 */
export function McpConnectionView({
  connectionId,
  connected,
}: {
  connectionId: string;
  connected: boolean;
}) {
  const { user, isLoading: sessionLoading } = useSession();
  const { identity } = useLocalIdentity();
  const router = useRouter();

  const connectionRead = useCachedRead<McpConnectionDetail>({
    identity,
    key: `mcp:connection:${connectionId}`,
    read: () => getMcpConnection(connectionId),
    enabled: Boolean(user) && !sessionLoading,
    sensitive: true,
  });

  // A connection the server says is gone is not painted from the device: the
  // copy is the last answer, not a claim that the row still exists.
  const notFound = connectionRead.error instanceof ApiError && connectionRead.error.status === 404;
  const connection = notFound ? null : connectionRead.data;
  const failed = connectionRead.failed && !notFound;
  const offline = connectionRead.error instanceof ApiError && connectionRead.error.isNetworkError;
  // A cached connection stays readable, but every mutation on it waits for the
  // fresh answer: a stale grant must not look like it may be changed (ADR-0268,
  // #2409).
  const actionsVerified = connectionRead.isFresh && !connectionRead.isRefreshing;

  const [actionError, setActionError] = useState<string | null>(null);
  const [busyTool, setBusyTool] = useState<string | null>(null);
  const [savingPermission, setSavingPermission] = useState(false);
  const [savingEnabled, setSavingEnabled] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keySaved, setKeySaved] = useState(false);

  const load = useCallback(async () => {
    await connectionRead.refresh();
  }, [connectionRead]);

  const changePermission = async (level: McpPermissionLevel) => {
    if (!connection || !actionsVerified || level === connection.permissionLevel) return;
    setSavingPermission(true);
    setActionError(null);
    const result = await updateMcpConnection(connection.id, { permissionLevel: level });
    setSavingPermission(false);
    if (!result.success) {
      setActionError(result.error ?? MCP_CONNECTION_COPY.saveFailed);
      return;
    }
    await load();
  };

  const toggleEnabled = async () => {
    if (!connection || !actionsVerified) return;
    setSavingEnabled(true);
    setActionError(null);
    const result = await updateMcpConnection(connection.id, { enabled: !connection.enabled });
    setSavingEnabled(false);
    if (!result.success) {
      setActionError(result.error ?? MCP_CONNECTION_COPY.saveFailed);
      return;
    }
    await load();
  };

  /**
   * The one repair a dead grant has (#1227): the same consent flow again. It
   * reuses the connection's slot — `start` finds the live row — so a member who
   * hit a cap is not asked to free one to reconnect an app they already have.
   */
  const reconnect = async () => {
    if (!connection || !actionsVerified) return;
    setReconnecting(true);
    setActionError(null);
    try {
      const started = await startMcpConnection(connection.registryName);
      if (started.kind === 'connected') {
        // A row that moved to no-auth (or a key) has no consent screen to visit.
        await load();
        setReconnecting(false);
        return;
      }
      // The consent page is a third party's origin; the whole document leaves.
      window.location.assign(started.authorizeUrl);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : MCP_CONNECTION_COPY.reconnectFailed);
      setReconnecting(false);
    }
  };

  /**
   * Replaces the key a key-mode connection holds (#1269): the one repair that
   * does not need a disconnect, and the rotation the security review asks for.
   */
  const replaceKey = async () => {
    if (!connection || !actionsVerified) return;
    const key = newKey.trim();
    if (key.length === 0) return;
    setSavingKey(true);
    setKeyError(null);
    setKeySaved(false);
    const result = await replaceMcpConnectionKey(connection.id, key);
    setSavingKey(false);
    if (!result.success) {
      setKeyError(result.error ?? MCP_CONNECTION_COPY.detailKeyFailed);
      return;
    }
    setNewKey('');
    setKeySaved(true);
    await load();
  };

  const toggleTool = async (tool: McpConnectionTool) => {
    if (!connection || !actionsVerified) return;
    setBusyTool(tool.name);
    setActionError(null);
    const result = await setMcpConnectionTool(connection.id, {
      toolName: tool.name,
      enabled: !tool.enabled,
    });
    setBusyTool(null);
    if (!result.success) {
      setActionError(result.error ?? MCP_CONNECTION_COPY.toolFailed);
      return;
    }
    await load();
  };

  const disconnect = async () => {
    if (!connection || !actionsVerified) return;
    setDisconnecting(true);
    setActionError(null);
    const result = await disconnectMcpConnection(connection.id);
    setDisconnecting(false);
    setConfirmOpen(false);
    if (!result.success) {
      setActionError(result.error ?? MCP_CONNECTION_COPY.saveFailed);
      return;
    }
    router.replace('/mcp/apps');
    router.refresh();
  };

  // The page's identity is not a property of a successful read (#2030). The
  // heading and the reach sentence sit outside the branch switch, so a loading,
  // guest, failed or unresolvable id still names the page it belongs to.
  const name = connection ? (connection.displayName ?? connection.registryName) : '';
  const staleTools = connection?.tools.some((tool) => tool.stale) ?? false;

  return (
    <div className="space-y-6">
      <header className="space-y-3 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>{name || MCP_STORE_COPY.connectionsTitle}</SectionTitleHighlight>
        </SectionTitle>
        <p className="mx-auto max-w-xl text-sm leading-relaxed text-balance text-muted-foreground">
          {MCP_CONNECTION_COPY.detailReach}
        </p>
      </header>

      {sessionLoading ? (
        <LoadingBlocks />
      ) : !user ? (
        <div className="flex flex-col items-center gap-4 px-4 py-6 text-center">
          <p
            data-visual="connection-sign-in-body"
            className="max-w-sm text-sm leading-relaxed text-balance text-muted-foreground"
          >
            {MCP_STORE_COPY.signInBody}
          </p>
          <SignInCta
            href={`/auth/login?redirect=${encodeURIComponent(`/mcp/apps/${connectionId}`)}`}
            visual="connection-cta"
          >
            {MCP_STORE_COPY.signIn}
          </SignInCta>
        </div>
      ) : notFound ? (
        <EmptyCard
          title={MCP_CONNECTION_COPY.detailNotFound}
          action={
            <Link
              href="/mcp/apps"
              className="inline-flex items-center justify-center rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              {MCP_CONNECTION_COPY.detailBackToApps}
            </Link>
          }
        />
      ) : failed ? (
        offline ? (
          <NeedsConnection
            message={MCP_CONNECTION_COPY.detailOffline}
            onRetry={() => void load()}
          />
        ) : (
          <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-center">
            <p className="text-sm font-bold text-destructive">{MCP_CONNECTION_COPY.detailFailed}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mx-auto inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-4 py-2 text-sm font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              <span>{MCP_STORE_COPY.retry}</span>
            </button>
          </div>
        )
      ) : connection === null ? (
        <LoadingBlocks />
      ) : (
        <>
          {connected && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3 text-sm font-bold text-primary"
            >
              <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
              {MCP_CONNECTION_COPY.connectedBanner}
            </p>
          )}

          {connection.status === 'needs_reauth' && (
            <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
              <p className="flex items-start gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                {/* The OAuth sentence is about the grant; the key and no-auth modes
                carry the service's own sentence, which names their repair. */}
                {connection.authMode === 'oauth'
                  ? MCP_CONNECTION_COPY.detailNeedsReauth
                  : (connection.lastError ?? MCP_CONNECTION_COPY.detailNeedsReauth)}
              </p>
              {/* The repair is a consent only for an OAuth connection; a key has its
              own field below, and a no-auth row has nothing left to repair. */}
              {connection.authMode === 'oauth' && (
                <button
                  type="button"
                  onClick={() => void reconnect()}
                  disabled={reconnecting || !actionsVerified}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-selected px-3 py-1.5 text-xs font-bold text-selected-foreground transition-safe hover:bg-selected/90 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                  {reconnecting ? (
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  {reconnecting ? MCP_CONNECTION_COPY.reconnecting : MCP_CONNECTION_COPY.reconnect}
                </button>
              )}
            </div>
          )}
          {connection.status === 'error' && (
            <Notice tone="danger">
              {connection.lastError ?? MCP_CONNECTION_COPY.detailUnreachable}
            </Notice>
          )}
          {/* A refusal the provider answered with a scope, not a dead grant: the
          sentence names the permission and the widen control below is the
          repair. The connection stays usable for everything the grant covers. */}
          {connection.status === 'active' && connection.lastError && (
            <Notice tone="warning">{connection.lastError}</Notice>
          )}
          {staleTools && <Notice tone="warning">{MCP_CONNECTION_COPY.detailStale}</Notice>}

          {actionError && <Notice tone="danger">{actionError}</Notice>}

          <section aria-labelledby="mcp-permission-title" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 id="mcp-permission-title" className="text-base font-extrabold text-foreground">
                {MCP_CONNECTION_COPY.detailPermissionTitle}
              </h2>

              {/* The switch is the connection's, not a state word: `aria-checked`
              already says enabled or disabled, and «مُفعَّل» named it twice while
              giving a screen-reader user no idea whose switch it was (#2453). */}
              <button
                type="button"
                role="switch"
                aria-checked={connection.enabled}
                aria-label={name}
                onClick={() => void toggleEnabled()}
                disabled={savingEnabled || !actionsVerified}
                className={
                  connection.enabled
                    ? 'inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary transition-safe duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                    : 'inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-3 py-1.5 text-xs font-bold text-muted-foreground transition-safe duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                }
              >
                {savingEnabled ? (
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                {connection.enabled
                  ? MCP_CONNECTION_COPY.connectionEnabled
                  : MCP_STORE_COPY.connectionDisabled}
              </button>
            </div>

            <div
              role="radiogroup"
              aria-labelledby="mcp-permission-title"
              className="grid gap-2 sm:grid-cols-3"
            >
              {MCP_PERMISSION_LEVELS.map((level) => {
                const active = connection.permissionLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={savingPermission || !actionsVerified}
                    onClick={() => void changePermission(level)}
                    className={
                      active
                        ? 'rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-bold text-primary transition-safe duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                        : 'rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-xs font-bold text-muted-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                    }
                  >
                    {permissionCopy(level)}
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="mcp-scopes-title" className="space-y-3">
            {connection.authMode === 'oauth' ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <h2 id="mcp-scopes-title" className="text-base font-extrabold text-foreground">
                    {MCP_CONNECTION_COPY.detailScopesTitle}
                  </h2>

                  {/* One repair, one control: a dead grant already has its own button in
                  the banner, and two of them for the same flow would read as two
                  different actions. */}
                  {connection.status !== 'needs_reauth' && (
                    <button
                      type="button"
                      onClick={() => void reconnect()}
                      disabled={reconnecting || !actionsVerified}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border/60 bg-card/60 px-3 py-1.5 text-xs font-bold text-muted-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                    >
                      {reconnecting ? (
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                      )}
                      {reconnecting ? MCP_CONNECTION_COPY.reconnecting : MCP_CONNECTION_COPY.widen}
                    </button>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-muted-foreground">
                  {MCP_CONNECTION_COPY.detailScopesBody}
                </p>

                {connection.scopes.length === 0 ? (
                  <p className="rounded-2xl border border-border/50 bg-card/60 px-4 py-3 text-xs text-muted-foreground">
                    {MCP_CONNECTION_COPY.detailScopesEmpty}
                  </p>
                ) : (
                  <ul
                    className="flex flex-wrap gap-1.5"
                    aria-label={MCP_CONNECTION_COPY.detailScopesTitle}
                  >
                    {connection.scopes.map((scope) => (
                      <li
                        key={scope}
                        dir="ltr"
                        className="rounded-lg border border-border/60 bg-muted/40 px-2 py-1 font-mono text-[11px] text-muted-foreground"
                      >
                        {scope}
                      </li>
                    ))}
                  </ul>
                )}

                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {MCP_CONNECTION_COPY.detailScopesAsk}
                </p>
              </>
            ) : (
              <>
                {/* A key or a no-auth connection has no grant to read and no consent
                to widen (#1269); what it has is a credential — or nothing — and
                the one repair is a new key. */}
                <h2 id="mcp-scopes-title" className="text-base font-extrabold text-foreground">
                  {MCP_CONNECTION_COPY.detailAuthTitle}
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {connection.authMode === 'api_key'
                    ? MCP_CONNECTION_COPY.detailAuthApiKey
                    : MCP_CONNECTION_COPY.detailAuthNone}
                </p>

                {connection.authMode === 'api_key' && (
                  <div className="space-y-2 rounded-2xl border border-border/50 bg-card/60 px-4 py-3">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {MCP_CONNECTION_COPY.detailKeyBody}
                    </p>
                    <label
                      htmlFor="mcp-new-key"
                      className="block text-xs font-bold text-foreground"
                    >
                      {MCP_CONNECTION_COPY.detailKeyLabel}
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="mcp-new-key"
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        spellCheck={false}
                        value={newKey}
                        placeholder={MCP_CONNECTION_COPY.detailKeyPlaceholder}
                        onChange={(event) => {
                          setNewKey(event.target.value);
                          setKeyError(null);
                          setKeySaved(false);
                        }}
                        className="min-w-0 flex-1 rounded-xl border border-border/60 bg-background px-3 py-2 font-mono text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                      />
                      <button
                        type="button"
                        onClick={() => void replaceKey()}
                        disabled={savingKey || newKey.trim().length === 0 || !actionsVerified}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-xs font-bold text-foreground transition-safe duration-150 ease-out hover:border-primary/30 hover:text-primary disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                      >
                        {savingKey ? (
                          <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check aria-hidden="true" className="h-3.5 w-3.5" />
                        )}
                        {MCP_CONNECTION_COPY.detailKeyAction}
                      </button>
                    </div>
                    {keyError && (
                      <p role="alert" className="text-xs font-bold text-destructive">
                        {keyError}
                      </p>
                    )}
                    {keySaved && (
                      <p role="status" className="text-xs font-bold text-primary">
                        {MCP_CONNECTION_COPY.detailKeyDone}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          <section aria-labelledby="mcp-tools-title" className="space-y-3">
            <h2 id="mcp-tools-title" className="text-base font-extrabold text-foreground">
              {MCP_CONNECTION_COPY.detailToolsTitle}
            </h2>

            {connection.tools.length === 0 ? (
              <p className="rounded-2xl border border-border/50 bg-card/60 px-4 py-5 text-center text-sm text-muted-foreground">
                {MCP_CONNECTION_COPY.detailToolsEmpty}
              </p>
            ) : (
              <ul className="space-y-2">
                {connection.tools.map((tool, index) => (
                  <li
                    key={tool.name}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-border/50 bg-card/60 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p
                        id={`mcp-tool-name-${index}`}
                        dir="auto"
                        className="truncate font-mono text-xs font-bold text-foreground"
                      >
                        {tool.name}
                      </p>
                      {tool.description && (
                        <p dir="auto" className="line-clamp-2 text-xs text-muted-foreground">
                          {tool.description}
                        </p>
                      )}
                      <p className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className={
                            tool.readOnly
                              ? 'rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-bold text-muted-foreground'
                              : 'rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-bold text-amber-600 dark:text-amber-300'
                          }
                        >
                          {tool.readOnly
                            ? MCP_CONNECTION_COPY.toolReads
                            : MCP_CONNECTION_COPY.toolWrites}
                        </span>
                        {tool.stale && (
                          <span className="rounded-full border border-destructive/30 bg-destructive/5 px-2 py-0.5 font-bold text-destructive">
                            {MCP_CONNECTION_COPY.toolStale}
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Named by the row's own tool name, not by the pill: the
                    switch's state is `aria-checked`, and «مُفعَّلَة» named all 285
                    of them the same (#2453). */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tool.enabled}
                      aria-labelledby={`mcp-tool-name-${index}`}
                      disabled={busyTool !== null || !actionsVerified}
                      onClick={() => void toggleTool(tool)}
                      className={
                        tool.enabled
                          ? 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary transition-safe duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                          : 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-3 py-1.5 text-xs font-bold text-muted-foreground transition-safe duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
                      }
                    >
                      {busyTool === tool.name ? (
                        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check aria-hidden="true" className="h-3.5 w-3.5" />
                      )}
                      {tool.enabled
                        ? MCP_CONNECTION_COPY.toolEnabled
                        : MCP_CONNECTION_COPY.toolDisabled}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={disconnecting || !actionsVerified}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm font-bold text-destructive/90 transition-safe duration-150 ease-out hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/30"
            >
              <Unplug aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>{MCP_CONNECTION_COPY.detailDisconnect}</span>
            </button>
          </div>

          <ConfirmDialog
            open={confirmOpen}
            title={MCP_CONNECTION_COPY.detailDisconnectTitle}
            message={MCP_CONNECTION_COPY.detailDisconnectMessage.replace('{name}', name)}
            confirmLabel={MCP_CONNECTION_COPY.confirmDisconnect}
            cancelLabel={MCP_STORE_COPY.cancel}
            onConfirm={() => void disconnect()}
            onCancel={() => {
              if (!disconnecting) setConfirmOpen(false);
            }}
            isConfirming={disconnecting}
            icon={Unplug}
          />
        </>
      )}
    </div>
  );
}

function permissionCopy(level: McpPermissionLevel): string {
  switch (level) {
    case 'reads':
      return MCP_STORE_COPY.permissionReads;
    case 'all':
      return MCP_STORE_COPY.permissionAll;
    case 'ask':
      return MCP_STORE_COPY.permissionAsk;
  }
}

function Notice({ tone, children }: { tone: 'warning' | 'danger'; children: React.ReactNode }) {
  return (
    <p
      role="status"
      className={
        tone === 'danger'
          ? 'flex items-start gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-bold text-destructive'
          : 'flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-600 dark:text-amber-300'
      }
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function LoadingBlocks() {
  return (
    <div className="space-y-2.5" aria-busy="true" aria-label={MCP_STORE_COPY.loadingLabel}>
      <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
      <div className="h-20 rounded-2xl border border-border/40 bg-muted/40 animate-pulse" />
    </div>
  );
}
