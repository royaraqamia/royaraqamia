import { getAdminSupabase } from '@/backend/config/supabase';
import type { Database, Json } from '@/backend/models/database.types';
import { APP_TOOL_EMBEDDING } from '@/backend/shared/domain/app-tool-embeddings';
import type { McpAuthMode } from '@/backend/shared/domain/mcp-remote';
import { catalogSearchPattern, decodeCatalogCursor, encodeCatalogCursor } from './catalog-cursor';

/**
 * Persistence for the outbound MCP marketplace (ADR-0155).
 *
 * Every table behind this file is service-role only, so the admin client is the
 * only client that may read one — `20261114110000_mcp_marketplace_foundation.sql`
 * revokes anon and authenticated and grants the service role. A member's row is
 * addressed by `user_id` in the query rather than by a policy, which is why every
 * read here takes the user id and filters on it: the database is not going to
 * refuse on our behalf.
 *
 * Ciphertexts cross this boundary as they are stored. Encryption and decryption
 * live in `backend/shared/mcp-token-crypto.ts` and are the service's job, so this
 * file never holds a plaintext token and never imports a key.
 */

const CATALOG_TABLE = 'mcp_catalog_servers';
/** The registry names the pass in flight has read (#2196). */
const CATALOG_SEEN_TABLE = 'mcp_catalog_sync_seen';
const CATALOG_SYNC_TABLE = 'mcp_catalog_sync_state';
const CATALOG_EVENTS_TABLE = 'mcp_catalog_verification_events';
const CATALOG_LATEST_VERIFICATIONS_VIEW = 'mcp_catalog_latest_verifications';
const CONNECTIONS_TABLE = 'mcp_connections';
const CREDENTIALS_TABLE = 'mcp_connection_credentials';
const TOOLS_TABLE = 'mcp_connection_tools';
const ATTEMPTS_TABLE = 'mcp_connect_attempts';
const REGISTRATIONS_TABLE = 'mcp_oauth_client_registrations';

/** What the connect flow needs to know about a catalogue row before it starts. */
export interface McpCatalogServerRecord {
  registry_name: string;
  title: string | null;
  /** The drawn name an admin wrote; the copy event compares it. */
  title_override: string | null;
  description: string | null;
  name_ar: string | null;
  description_ar: string | null;
  remote_url: string;
  /** The admin's choice of remote; `null` follows the registry's first one. */
  remote_override: string | null;
  status: string;
  blocked_at: string | null;
  blocked_reason: string | null;
  /** The two measured sources, and the mark we ship or an admin chose. */
  registry_icon_url: string | null;
  registry_icon_mime: string | null;
  probe_icon_url: string | null;
  probe_icon_mime: string | null;
  /** A same-origin path or an https URL; wins over both measured sources. */
  icon_override: string | null;
  /** The admin's vouch; a row without one is not in the store. */
  verified_at: string | null;
  /** How the row is linked (#1269); an admin's decision the sync never writes. */
  auth_mode: string;
  /** What the last probe measured, or `null` when it could not tell. */
  probe_auth_mode: string | null;
  /** Where an `api_key` row's key goes, and the scheme it is prefixed with. */
  api_key_header: string | null;
  api_key_prefix: string | null;
  /** The measured verdict; `null` is "nobody has asked yet". */
  connectable: boolean | null;
  connectable_reason: string | null;
  probed_at: string | null;
}

/** One registry row, reduced to the columns the mirror keeps. */
export interface McpCatalogUpsertRow {
  registryName: string;
  title: string | null;
  description: string | null;
  version: string | null;
  remoteUrl: string;
  /**
   * A curated row may name its own authentication mode (ADR-0155 amendment).
   * Registry rows leave this empty and keep the column's `oauth` default.
   */
  authMode?: McpAuthMode;
  iconUrl: string | null;
  iconMime: string | null;
  status: 'active' | 'deprecated' | 'deleted';
  publishedAt: string | null;
  registryUpdatedAt: string | null;
  /**
   * The registry's `remotes[]` as the Admin Console's picker draws it. The
   * projection keeps this list rather than the document it came from (#2196).
   */
  remotes: McpCatalogRemote[];
}

/** One address the registry published for a row, as the picker draws it. */
export interface McpCatalogRemote {
  type: string;
  url: string;
}

/** A catalogue row as a list draws it, member or admin. */
export interface McpCatalogListRow {
  registry_name: string;
  title: string | null;
  title_override: string | null;
  description: string | null;
  name_ar: string | null;
  description_ar: string | null;
  remote_url: string;
  /** The admin's choice of remote; `null` follows the registry's first one. */
  remote_override: string | null;
  status: string;
  version: string | null;
  published_at: string | null;
  fetched_at: string;
  registry_icon_url: string | null;
  registry_icon_mime: string | null;
  probe_icon_url: string | null;
  probe_icon_mime: string | null;
  /** A mark we ship ourselves, same-origin; wins over both captured sources. */
  icon_override: string | null;
  featured_rank: number | null;
  verified_at: string | null;
  blocked_at: string | null;
  blocked_reason: string | null;
  /** How the row is linked (#1269), and what the probe measured beside it. */
  auth_mode: string;
  probe_auth_mode: string | null;
  api_key_header: string | null;
  api_key_prefix: string | null;
  connectable: boolean | null;
  connectable_reason: string | null;
  probed_at: string | null;
}

/** A catalogue row claimed from the probe queue under a lease (#2704). */
export interface McpCatalogClaimedRow extends McpCatalogListRow {
  lease_token: string;
  attempts: number;
}

/** One probe outcome as the runner reports it against its lease. */
export interface McpCatalogProbeResultInput {
  registryName: string;
  leaseToken: string;
  state: 'ready' | 'waiting' | 'done';
  connectable: boolean | null;
  reason: string | null;
  authMode: string | null;
  iconUrl: string | null;
  iconMime: string | null;
  outcome: string | null;
  skipReason: string | null;
  skipDetail: string | null;
  nextProbeAt: string;
}

/** The probe queue's observable invariant (#2704). */
export interface McpCatalogProbeQueueMetrics {
  dueCount: number;
  oldestEligibleAt: string | null;
  arrivalsPerDay: number;
  drainedPerDay: number;
  lastDrainedAt: string | null;
  storeVisible: number;
  unverified: number;
  trend: Array<{
    day: string;
    backlog: number;
    arrivals: number;
    drained: number;
    storeVisible: number | null;
    unverified: number | null;
  }>;
}

/** What a probe needs: the address, the mode it measures in, and whether the verdict is due. */
export interface McpCatalogAddressRecord {
  registry_name: string;
  remote_url: string;
  /** The address the admin chose, when it differs from the registry's. */
  remote_override: string | null;
  /** The mode the probe measures in (#1269). */
  auth_mode: string;
  probed_at: string | null;
  blocked_at: string | null;
  status: string;
}

/** How far a pass through the registry got, and what the last run did. */
export interface McpCatalogSyncStateRecord {
  cursor: string | null;
  pass_started_at: string | null;
  pass_completed_at: string | null;
  pass_rows: number;
  last_run_at: string | null;
  last_run_rows: number;
  /** False means the last run did not reach the end of its window. */
  last_run_completed: boolean;
  /** Pages read in the current window, carried across runs that resume it. */
  last_run_pages: number | null;
  last_error: string | null;
}

/**
 * One act on a catalogue row, as it is appended to the log (#1293).
 *
 * The record is the answer to "who did this, on what evidence": `actor` is an
 * admin's email or `agent:mcp-catalog`, `source` is where a written value came
 * from, and `evidence` names the field, the source URL or the checks a decision
 * rested on. It is append-only in the database, so a correction is a new event.
 */
export type McpCatalogEventAction = 'verify' | 'withdraw' | 'mark' | 'copy' | 'skip';

export type McpCatalogEventSource =
  'logo_uri' | 'brand' | 'simple_icons' | 'repo' | 'registry' | 'machine' | 'none';

export interface McpCatalogEventInput {
  registryName: string;
  actor: string;
  action: McpCatalogEventAction;
  source: McpCatalogEventSource;
  evidence: Json;
}

export interface McpCatalogEventRecord {
  registry_name: string;
  actor: string;
  action: McpCatalogEventAction;
  source: McpCatalogEventSource;
  evidence: Json;
  created_at: string;
}

/**
 * The columns every list selects. The picker's `remotes` is deliberately
 * absent: it is fetched only when the Admin Console's remote picker opens.
 */
const CATALOG_LIST_COLUMNS =
  'registry_name, title, title_override, description, name_ar, description_ar, remote_url, remote_override, status, version, published_at, fetched_at, registry_icon_url, registry_icon_mime, probe_icon_url, probe_icon_mime, icon_override, featured_rank, verified_at, blocked_at, blocked_reason, auth_mode, probe_auth_mode, api_key_header, api_key_prefix, connectable, connectable_reason, probed_at';

/**
 * What a sync compares before it writes: the columns its payload would change.
 * Reading them is the price of not rewriting 56,000 rows for a timestamp — a
 * pass over an unchanged registry now writes nothing at all (#2196).
 */
const CATALOG_PREVIOUS_COLUMNS =
  'registry_name, title, description, version, remote_url, remote_override, status, published_at, registry_updated_at, registry_icon_url, registry_icon_mime, auth_mode, remotes';

/**
 * PostgREST takes the rows in the body and the names in the URL, so both are
 * chunked: a full pass is tens of thousands of rows and neither a 30k-element
 * `in()` nor one 30k-row upsert fits in one request.
 */
const CATALOG_UPSERT_BATCH = 200;
const CATALOG_LOOKUP_BATCH = 150;

/**
 * A curated store is small. Drawing it in one query keeps the order pair
 * (`featured_rank`, `registry_name`) honest without a two-key cursor; a
 * directory that outgrows this needs pagination, not a bigger number.
 */
const STORE_MAX_ROWS = 200;

/**
 * A run's page is at most this many rows, and passing over a week of skips
 * costs one row each: the window is the page plus the rows to skip, never the
 * whole mirror.
 */
const CATALOG_AGENT_PAGE_MAX = 500;

/** How many skip events are read to find the rows a run should pass over. */
const CATALOG_SKIP_LOOKBACK = 1000;

/** The mirror's insert shape, so a payload typo is a type error rather than a 400. */
type CatalogInsert = Database['public']['Tables']['mcp_catalog_servers']['Insert'];

/** The row a sync compares its payload with, one column per field it writes. */
type CatalogPreviousRow = {
  registry_name: string;
  title: string | null;
  description: string | null;
  version: string | null;
  remote_url: string;
  remote_override: string | null;
  status: string;
  published_at: string | null;
  registry_updated_at: string | null;
  registry_icon_url: string | null;
  registry_icon_mime: string | null;
  auth_mode: string;
  remotes: Json;
};

/**
 * The picker's list as a comparable string. `jsonb` keeps object keys in its own
 * order, so two equal lists are not two equal `JSON.stringify`s unless the
 * projection is fixed first.
 */
function remotesKey(value: unknown): string {
  if (!Array.isArray(value)) return '[]';
  const pairs: Array<[string, string]> = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { url, type } = item as { url?: unknown; type?: unknown };
    if (typeof url !== 'string' || url.length === 0) continue;
    pairs.push([url, typeof type === 'string' && type.length > 0 ? type : 'remote']);
  }
  return JSON.stringify(pairs);
}

/** `timestamptz` comes back as `+00:00` while the registry sends `Z`. */
function sameTime(previous: string | null, next: string | null): boolean {
  if (previous === null || next === null) return previous === next;
  return Date.parse(previous) === Date.parse(next);
}

/** Did anything the payload would write actually change? */
function projectionMatches(previous: CatalogPreviousRow, row: McpCatalogUpsertRow): boolean {
  return (
    previous.title === row.title &&
    previous.description === row.description &&
    previous.version === row.version &&
    previous.remote_url === row.remoteUrl &&
    previous.status === row.status &&
    sameTime(previous.published_at, row.publishedAt) &&
    sameTime(previous.registry_updated_at, row.registryUpdatedAt) &&
    previous.registry_icon_url === row.iconUrl &&
    previous.registry_icon_mime === row.iconMime &&
    remotesKey(previous.remotes) === remotesKey(row.remotes) &&
    // Registry rows leave `auth_mode` to the admin and the column default, so
    // a payload without one never disagrees with what is stored.
    (row.authMode === undefined || previous.auth_mode === row.authMode)
  );
}

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    batches.push(items.slice(start, start + size));
  }
  return batches;
}

export type McpConnectionStatus = 'active' | 'needs_reauth' | 'error' | 'revoked';
export type McpPermissionLevel = 'ask' | 'reads' | 'all';

export interface McpConnectionRecord {
  id: string;
  user_id: string;
  registry_name: string;
  server_url: string;
  display_name: string | null;
  enabled: boolean;
  permission_level: McpPermissionLevel;
  status: McpConnectionStatus;
  /** How this connection authenticates (#1269), fixed when it was made. */
  auth_mode: McpAuthMode;
  tool_count: number;
  connected_at: string;
  last_used_at: string | null;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface McpConnectionCredentialsRecord {
  connection_id: string;
  /** The OAuth half: all `null` on a connection that holds a key instead. */
  authorization_server: string | null;
  token_endpoint: string | null;
  registration_kind: 'dcr' | 'static' | null;
  client_id: string | null;
  client_secret_enc: string | null;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  scope: string | null;
  expires_at: string | null;
  issued_at: string;
  metadata: Json | null;
  /** The key half (#1269): the ciphertext and the header it belongs in. */
  api_key_enc: string | null;
  api_key_header: string | null;
  api_key_prefix: string | null;
  /** The caller spending the refresh token, or `null` when nobody is. */
  refresh_claimed_at: string | null;
}

export interface McpConnectionToolRecord {
  connection_id: string;
  tool_name: string;
  description: string | null;
  input_schema: Json | null;
  read_only: boolean;
  enabled: boolean;
  last_seen_at: string;
}

/** What a `tools/list` answer becomes, before the repository touches it. */
export interface McpToolInput {
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

/** What the vector store already holds for one tool (#1917). */
export interface McpToolEmbeddingHeld {
  tool_name: string;
  model: string;
  source_hash: string;
}

/** One tool's vector to store, replacing whatever the same key held. */
export interface McpToolEmbeddingWrite {
  connectionId: string;
  toolName: string;
  model: string;
  sourceHash: string;
  embedding: number[];
}

/** One tool's closeness to a query, as the database ranked it. */
export interface McpToolSimilarity {
  connectionId: string;
  toolName: string;
  similarity: number;
}

export interface McpConnectAttemptRecord {
  state_hash: string;
  user_id: string;
  registry_name: string;
  server_url: string;
  code_verifier_enc: string;
  redirect_uri: string;
  created_at: string;
  expires_at: string;
}

export interface McpClientRegistrationRecord {
  authorization_server: string;
  redirect_uri: string;
  client_id: string;
  client_secret_enc: string | null;
  registration_kind: 'dcr' | 'static';
  /**
   * The scope set the client was registered for, space-delimited and `''` when
   * it named none. It is part of the identity of the registration, not a note:
   * a provider that fixes the grant at registration (measured: Supabase) cannot
   * be widened by a second consent through the same client (#1230).
   */
  scope: string;
}

export interface McpMarketplaceRepository {
  getCatalogServer(registryName: string): Promise<McpCatalogServerRecord | null>;

  // ---- the catalogue mirror (phase 2, #1223) ----

  /**
   * Upserts one batch of registry rows by `registry_name`.
   *
   * The registry's own columns move; ours do not. `name_ar`, `description_ar`,
   * `blocked_at` and `blocked_reason` are an admin's work and are never in the
   * payload, so a sync cannot undo a takedown or a translation. A row whose
   * `remote_url` changed loses its verdict in the same write — the address is
   * what the probe measured, so a moved address is an unmeasured one.
   *
   * Only a row whose projection actually changed is written (#2196): a sync
   * over an unchanged registry inserts nothing and updates nothing, so the cost
   * is proportional to change rather than to the registry's size.
   */
  upsertCatalogServers(rows: McpCatalogUpsertRow[]): Promise<void>;

  /**
   * Remembers the registry names this pass has read, so a completed pass can
   * retire the rows that are not among them (#2196). Idempotent: a resumed pass
   * reads pages it may already have named.
   */
  addSeenCatalogServers(registryNames: string[]): Promise<void>;

  /** Forgets the seen names: a new pass starts, or a completed one closed. */
  clearSeenCatalogServers(): Promise<void>;

  /**
   * Marks every row a completed pass did not name as `deleted`.
   *
   * Never a delete: a live connection references the row, and a registry reset
   * must not take a member's grant with it. The set comparison is one statement
   * in the database; doing it from here would read tens of thousands of names.
   */
  retireUnseenCatalogServers(): Promise<number>;

  /** Retires named rows: the registry served them as `deleted` without an address. */
  retireCatalogServers(registryNames: string[]): Promise<void>;

  /**
   * Deletes a row the registry retired and nobody ever published, after the
   * retention window. Rows with a connection, a verification event, a vouch, a
   * rank, or a takedown are left alone.
   */
  sweepRetiredCatalogServers(retainDays: number): Promise<number>;

  /** Rows the store still lists; a pass that saw far fewer is an outage. */
  countCatalogServers(): Promise<number>;

  /** The registry's addresses for one row, read only by the Admin Console's picker. */
  getCatalogRemotes(registryName: string): Promise<Json | null>;

  /** One keyset page; `includeHidden` is the Admin Console's takedown list. */
  listCatalogServers(input: {
    q: string;
    cursor: string | null;
    limit: number;
    includeHidden: boolean;
    /**
     * The member's store: verified, connectable, active and unblocked, in store
     * order. The Admin Console passes `false` and sees everything but deleted.
     */
    storeOnly: boolean;
  }): Promise<{ rows: McpCatalogListRow[]; nextCursor: string | null }>;

  /** The addresses behind a page's rows, for the on-demand probe. */
  getCatalogAddresses(registryNames: string[]): Promise<McpCatalogAddressRecord[]>;

  /**
   * The capped page an unattended run works on (#1293): active, unblocked rows,
   * unverified first, then the ones whose measurement is oldest. Blocked and
   * retired rows are never offered; the agent's takedown is a withdraw.
   *
   * `skip` names the rows a recent run already recorded as waiting. An
   * unverified row on that list is passed over, so a page of rows that cannot
   * publish does not sit at the head of every run. A published row is never
   * passed over: re-checking it is how a withdrawal is found.
   */
  listAgentCandidates(limit: number, skip?: readonly string[]): Promise<McpCatalogListRow[]>;

  /**
   * Leases a batch of due probe rows from the durable queue (#2704). The
   * deterministic probe path is bounded by `limit` (up to 2,000), not by the
   * model's 20-row candidate cap; a second claim cannot take the same page.
   */
  claimAgentCandidates(limit: number, leaseSeconds: number): Promise<McpCatalogClaimedRow[]>;

  /** The probed-and-connectable rows the sourcing/model step may work on. */
  listReadyAgentCandidates(limit: number): Promise<McpCatalogListRow[]>;

  /** Records one claimed page's deterministic probe outcomes under its leases. */
  settleCatalogProbeBatch(results: McpCatalogProbeResultInput[]): Promise<number>;

  /** Moves a queue row after a catalogue act (verify, withdraw, skip, mark, copy). */
  touchCatalogProbeQueue(
    registryName: string,
    state: 'ready' | 'waiting' | 'done',
    nextProbeAt: string,
    outcome: string | null
  ): Promise<void>;

  /** The queue backlog, oldest-eligible age, arrivals/drain rates and trend. */
  catalogProbeQueueMetrics(): Promise<McpCatalogProbeQueueMetrics>;

  /**
   * The three counts the console and the run summary share (#1293, half 3):
   * eligible (a row the store could publish), published (the admission rule
   * holds), and waiting on a human (the newest event for the row is a skip).
   */
  catalogCoverage(): Promise<{ eligible: number; published: number; waiting: number }>;

  /** The newest skip per row: who is waiting, why, and since when. */
  listLatestSkips(limit: number): Promise<McpCatalogEventRecord[]>;

  /**
   * The rows whose newest act was a skip since `since`: the page passes over
   * them so a run advances past a row that cannot publish today.
   */
  listRecentSkips(since: string): Promise<string[]>;

  /** Catalogue rows by name, for the wait list's titles and marks. */
  getCatalogRows(registryNames: string[]): Promise<McpCatalogListRow[]>;

  /**
   * Verified rows whose verdict is due again. The store must stop offering a
   * server that went down even when no member draws it, so the sync re-probes
   * these rather than waiting for a screen.
   */
  listVerifiedAddresses(limit: number): Promise<McpCatalogAddressRecord[]>;

  saveCatalogProbe(
    registryName: string,
    probe: {
      connectable: boolean;
      reason: string | null;
      /** What the probe measured, beside the mode the row carries (#1269). */
      authMode: string | null;
      probedAt: string;
      iconUrl: string | null;
      iconMime: string | null;
    }
  ): Promise<void>;

  /** The takedown switch, the overrides, and the store's admission. */
  updateCatalogServer(
    registryName: string,
    patch: Partial<{
      blocked_at: string | null;
      blocked_reason: string | null;
      name_ar: string | null;
      description_ar: string | null;
      verified_at: string | null;
      verification_withdrawn_at: string | null;
      featured_rank: number | null;
      title_override: string | null;
      icon_override: string | null;
      remote_override: string | null;
      auth_mode: McpAuthMode;
      api_key_header: string | null;
      api_key_prefix: string | null;
      connectable: boolean | null;
      connectable_reason: string | null;
      probed_at: string | null;
      probe_auth_mode: string | null;
      probe_icon_url: string | null;
      probe_icon_mime: string | null;
    }>
  ): Promise<void>;

  /** The launch set's brand names, written only where nobody wrote one first. */
  setTitleOverrideIfEmpty(registryName: string, title: string): Promise<void>;

  /**
   * Appends one act to the catalogue's log. The table refuses an update and a
   * delete, so this is the only write that exists.
   */
  recordCatalogEvent(event: McpCatalogEventInput): Promise<void>;

  /**
   * The newest verify or withdraw per named row: the date and actor the Admin
   * Console draws beside a row's state. One view query, not one per row.
   */
  latestCatalogVerifications(registryNames: string[]): Promise<McpCatalogEventRecord[]>;

  /**
   * The curated brand mark, written only where nobody has one: the same seam as
   * the title, so a later admin edit or a code change is not overwritten by the
   * sync that runs every day.
   */
  setIconOverrideIfEmpty(registryName: string, icon: string): Promise<void>;

  /**
   * The launch set's bootstrap: verify the named rows unless an admin already
   * withdrew the vouch. It is a no-op after the first run for every row that
   * still exists, and it never verifies a blocked or retired row.
   */
  verifyLaunchSet(registryNames: string[], verifiedAt: string): Promise<number>;

  getCatalogSyncState(): Promise<McpCatalogSyncStateRecord>;
  saveCatalogSyncState(patch: Partial<McpCatalogSyncStateRecord>): Promise<void>;

  /** The live connection for a member and a catalogue row, if there is one. */
  findLiveConnection(userId: string, registryName: string): Promise<McpConnectionRecord | null>;
  getConnection(userId: string, connectionId: string): Promise<McpConnectionRecord | null>;

  /**
   * Every connection the member holds that has not been revoked, newest first.
   *
   * It filters on `user_id` for the same reason every read here does: the
   * table is service-role only, so the database is not going to refuse on our
   * behalf.
   */
  listConnections(userId: string): Promise<McpConnectionRecord[]>;

  /**
   * Removes a connection the member owns. The credentials and the tools go with
   * it (`on delete cascade`); a row the member does not own is not touched.
   */
  deleteConnection(userId: string, connectionId: string): Promise<boolean>;

  /** One tool's switch. A name the connection does not advertise changes nothing. */
  setToolEnabled(connectionId: string, toolName: string, enabled: boolean): Promise<boolean>;
  createConnection(input: {
    userId: string;
    registryName: string;
    serverUrl: string;
    displayName: string | null;
    /** How the connection authenticates (#1269); it never changes afterwards. */
    authMode: McpAuthMode;
  }): Promise<McpConnectionRecord>;
  updateConnection(
    connectionId: string,
    patch: Partial<{
      display_name: string | null;
      enabled: boolean;
      permission_level: McpPermissionLevel;
      /** Set only when a re-link follows a catalogue row that moved auth mode. */
      auth_mode: McpAuthMode;
      status: McpConnectionStatus;
      tool_count: number;
      last_used_at: string;
      last_synced_at: string;
      last_error: string | null;
    }>
  ): Promise<void>;

  /** One row per connection: a re-authorisation replaces it, never adds one. */
  saveCredentials(input: {
    connectionId: string;
    authorizationServer: string;
    tokenEndpoint: string;
    registrationKind: 'dcr' | 'static';
    clientId: string;
    clientSecretEnc: string | null;
    accessTokenEnc: string;
    refreshTokenEnc: string | null;
    scope: string | null;
    expiresAt: string | null;
    metadata: Json | null;
  }): Promise<void>;
  getCredentials(connectionId: string): Promise<McpConnectionCredentialsRecord | null>;

  /**
   * Writes the key a member pasted and the header it belongs in (#1269),
   * replacing whatever the connection held. The row is upserted like a token
   * write: one credential per connection, and a re-entry is a replacement.
   */
  saveApiKey(input: {
    connectionId: string;
    apiKeyEnc: string;
    header: string;
    prefix: string | null;
  }): Promise<void>;

  /** Forgets the credential a connection holds; used when a row becomes no-auth. */
  deleteCredentials(connectionId: string): Promise<void>;

  /**
   * Claims the right to spend one refresh token, atomically.
   *
   * The write is conditional on nobody else holding the claim, so two callers
   * that notice the same expiring token cannot both exchange the same refresh
   * token — a provider that rotates answers the second with `invalid_grant`,
   * which reads to the member as a revocation they never made. A claim older
   * than `staleBefore` is abandoned by a caller that died mid-refresh, and may
   * be taken. `null` means another caller holds it.
   */
  claimRefresh(
    connectionId: string,
    now: string,
    staleBefore: string
  ): Promise<McpConnectionCredentialsRecord | null>;

  /** Gives the claim back after a refresh that produced nothing. */
  releaseRefresh(connectionId: string): Promise<void>;

  /**
   * Upserts what `tools/list` answered. Tools the server no longer advertises are
   * left in place — `last_seen_at` stops moving — because deleting them would
   * delete the member's own switches on a server's bad day.
   */
  saveTools(connectionId: string, tools: McpToolInput[]): Promise<void>;
  listTools(connectionId: string): Promise<McpConnectionToolRecord[]>;

  /**
   * What the vector store already holds for a connection, by tool (#1917).
   *
   * The hash is what the connect flow and the backfill compare against to embed
   * only the tools whose text moved.
   */
  listToolEmbeddingHashes(connectionId: string): Promise<McpToolEmbeddingHeld[]>;
  /** Upserts one tool's vector by `(connection_id, tool_name)`. */
  saveToolEmbeddings(rows: McpToolEmbeddingWrite[]): Promise<number>;
  /** The member's nearest tools for one query vector, best first. */
  nearestTools(
    connectionIds: string[],
    embedding: number[],
    limit: number
  ): Promise<McpToolSimilarity[]>;

  /** Every connection, for the backfill: the one reader that is not one member's. */
  listAllConnections(): Promise<McpConnectionRecord[]>;

  /**
   * Every tool of every connection the member could use right now: the
   * connection is enabled and not revoked, and the tool is switched on.
   *
   * Two queries rather than a join, because the tool table is keyed by
   * connection and the pair is small — a member holds tens of connections, not
   * thousands, and the assistant reads this once per turn.
   */
  listUsableTools(
    userId: string
  ): Promise<Array<{ connection: McpConnectionRecord; tool: McpConnectionToolRecord }>>;

  /** Starts a handshake. The state is stored hashed; the verifier encrypted. */
  saveAttempt(input: {
    stateHash: string;
    userId: string;
    registryName: string;
    serverUrl: string;
    codeVerifierEnc: string;
    redirectUri: string;
    expiresAt: string;
  }): Promise<void>;
  /**
   * Claims an attempt atomically: the row is deleted and returned in one
   * statement, so two callbacks carrying the same state cannot both exchange a
   * code. An expired row is not claimable, and it is gone either way — the
   * sweep's work is done here for the rows anyone actually touches.
   */
  claimAttempt(stateHash: string, now: string): Promise<McpConnectAttemptRecord | null>;

  getRegistration(
    authorizationServer: string,
    redirectUri: string
  ): Promise<McpClientRegistrationRecord | null>;
  saveRegistration(input: McpClientRegistrationRecord): Promise<void>;
}

export function createMcpMarketplaceRepository(
  supabase = getAdminSupabase()
): McpMarketplaceRepository {
  /** The newest skip per row: one event, not every run's repeat. */
  async function latestSkips(limit: number): Promise<McpCatalogEventRecord[]> {
    const { data, error } = await supabase
      .from(CATALOG_EVENTS_TABLE)
      .select('registry_name, actor, action, source, evidence, created_at')
      .eq('action', 'skip')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;

    const newest = new Map<string, McpCatalogEventRecord>();
    for (const event of (data ?? []) as McpCatalogEventRecord[]) {
      if (!newest.has(event.registry_name)) newest.set(event.registry_name, event);
    }
    return [...newest.values()];
  }

  /**
   * Rows whose newest act was a skip since `since`. Newest first, so the first
   * event seen for a name is the one that decides; a row verified after its
   * last skip keeps its place on the page because its newest act is the verify.
   */
  async function recentSkipNames(since: string): Promise<string[]> {
    const { data, error } = await supabase
      .from(CATALOG_EVENTS_TABLE)
      .select('registry_name, action, created_at')
      .in('action', ['skip', 'verify', 'withdraw'])
      .gt('created_at', since)
      .order('created_at', { ascending: false })
      .limit(CATALOG_SKIP_LOOKBACK);
    if (error) throw error;

    const newest = new Map<string, string>();
    for (const event of (data ?? []) as Array<{ registry_name: string; action: string }>) {
      if (!newest.has(event.registry_name)) newest.set(event.registry_name, event.action);
    }
    return [...newest.entries()].filter(([, action]) => action === 'skip').map(([name]) => name);
  }

  return {
    async getCatalogServer(registryName) {
      const { data, error } = await supabase
        .from(CATALOG_TABLE)
        .select(
          'registry_name, title, title_override, description, name_ar, description_ar, remote_url, remote_override, status, blocked_at, blocked_reason, registry_icon_url, registry_icon_mime, probe_icon_url, probe_icon_mime, icon_override, verified_at, auth_mode, probe_auth_mode, api_key_header, api_key_prefix, connectable, connectable_reason, probed_at'
        )
        .eq('registry_name', registryName)
        .maybeSingle();
      if (error) throw error;
      return data;
    },

    async upsertCatalogServers(rows) {
      if (rows.length === 0) return;

      const fetchedAt = new Date().toISOString();
      const names = rows.map((row) => row.registryName);

      /*
        The row as it stands, for two questions at once: did this address move
        (a moved address loses its verdict), and did anything this payload would
        write change at all? A sync over an unchanged registry writes nothing
        (#2196), so the read is the whole cost of a quiet pass.
      */
      const known = new Map<string, CatalogPreviousRow>();
      for (const batch of chunk(names, CATALOG_LOOKUP_BATCH)) {
        const { data, error } = await supabase
          .from(CATALOG_TABLE)
          .select(CATALOG_PREVIOUS_COLUMNS)
          .in('registry_name', batch);
        if (error) throw error;
        for (const row of (data ?? []) as unknown as CatalogPreviousRow[]) {
          known.set(row.registry_name, row);
        }
      }

      const effective = (url: string, override: string | null): string => override ?? url;

      const base = (row: McpCatalogUpsertRow): CatalogInsert => ({
        registry_name: row.registryName,
        title: row.title,
        description: row.description,
        version: row.version,
        remote_url: row.remoteUrl,
        transport: 'streamable-http',
        ...(row.authMode ? { auth_mode: row.authMode } : {}),
        // The registry's mark lives in its own columns: the probe's `logo_uri`
        // must survive the next sync, and the service prefers the probe's.
        registry_icon_url: row.iconUrl,
        registry_icon_mime: row.iconMime,
        status: row.status,
        published_at: row.publishedAt,
        registry_updated_at: row.registryUpdatedAt,
        remotes: row.remotes as unknown as Json,
        fetched_at: fetchedAt,
      });

      // A row nobody has mirrored yet is new, and a new address is unmeasured.
      const wasMeasured = (row: McpCatalogUpsertRow): boolean => {
        const previous = known.get(row.registryName);
        if (!previous) return false;
        return (
          effective(previous.remote_url, previous.remote_override) ===
          effective(row.remoteUrl, previous.remote_override)
        );
      };

      const writes: CatalogInsert[] = [];
      for (const row of rows) {
        const previous = known.get(row.registryName);
        // Unchanged is the common case: a daily pass re-reads every row and
        // most of them say exactly what they said yesterday.
        if (previous && projectionMatches(previous, row)) continue;

        const insert = base(row);
        if (wasMeasured(row)) {
          writes.push(insert);
          continue;
        }
        writes.push({
          ...insert,
          connectable: null,
          connectable_reason: null,
          probed_at: null,
          // The mark was measured at the old address, so it goes with the
          // verdict; the registry's own icon is rewritten above either way.
          probe_icon_url: null,
          probe_icon_mime: null,
        });
      }

      for (const batch of chunk(writes, CATALOG_UPSERT_BATCH)) {
        const { error } = await supabase
          .from(CATALOG_TABLE)
          .upsert(batch, { onConflict: 'registry_name' });
        if (error) throw error;
      }
    },

    async addSeenCatalogServers(registryNames) {
      if (registryNames.length === 0) return;
      for (const batch of chunk(registryNames, CATALOG_UPSERT_BATCH)) {
        const { error } = await supabase.from(CATALOG_SEEN_TABLE).upsert(
          batch.map((registry_name) => ({ registry_name })),
          { onConflict: 'registry_name', ignoreDuplicates: true }
        );
        if (error) throw error;
      }
    },

    async clearSeenCatalogServers() {
      // PostgREST refuses an unfiltered delete; a registry name is never empty.
      const { error } = await supabase.from(CATALOG_SEEN_TABLE).delete().neq('registry_name', '');
      if (error) throw error;
    },

    async retireUnseenCatalogServers() {
      const { data, error } = await supabase.rpc('mcp_catalog_retire_unseen');
      if (error) throw error;
      return (data as number | null) ?? 0;
    },

    async retireCatalogServers(registryNames) {
      if (registryNames.length === 0) return;
      const deletedAt = new Date().toISOString();
      for (const batch of chunk(registryNames, CATALOG_LOOKUP_BATCH)) {
        const { error } = await supabase
          .from(CATALOG_TABLE)
          .update({ status: 'deleted', deleted_at: deletedAt })
          .in('registry_name', batch);
        if (error) throw error;
      }
    },

    async sweepRetiredCatalogServers(retainDays) {
      const { data, error } = await supabase.rpc('mcp_catalog_sweep_retired', {
        p_retain_days: retainDays,
      });
      if (error) throw error;
      return (data as number | null) ?? 0;
    },

    async countCatalogServers() {
      const { count, error } = await supabase
        .from(CATALOG_TABLE)
        .select('registry_name', { count: 'exact', head: true })
        .neq('status', 'deleted');
      if (error) throw error;
      return count ?? 0;
    },

    async getCatalogRemotes(registryName) {
      const { data, error } = await supabase
        .from(CATALOG_TABLE)
        .select('remotes')
        .eq('registry_name', registryName)
        .maybeSingle();
      if (error) throw error;
      return (data?.remotes as Json | null | undefined) ?? null;
    },

    async listCatalogServers({ q, cursor, limit, includeHidden, storeOnly }) {
      /*
        The store is a curated directory, not a paginated catalogue: at most a
        couple of hundred rows, ordered by the admin's rank and then the registry
        key. That is one `order=` pair and no keyset cursor, which is why the
        table no longer needs a generated sort key.
      */
      let builder = supabase
        .from(CATALOG_TABLE)
        .select(CATALOG_LIST_COLUMNS)
        .limit(storeOnly ? STORE_MAX_ROWS : limit + 1);

      if (storeOnly) {
        builder = builder
          .order('featured_rank', { ascending: true, nullsFirst: false })
          .order('registry_name', { ascending: true });
      } else {
        builder = builder.order('registry_name', { ascending: true });
      }

      if (includeHidden) {
        // The takedown list shows the rows a member could meet — blocked and
        // deprecated included — but not the ones the registry retired, which no
        // screen can draw and no decision can restore.
        builder = builder.neq('status', 'deleted');
      } else {
        builder = builder.eq('status', 'active').is('blocked_at', null);
      }

      // The store's admission rule, in the query rather than the render: a row
      // nobody verified, or one the probe says cannot be connected, is not a row
      // a member may meet.
      if (storeOnly) {
        builder = builder.not('verified_at', 'is', null).eq('connectable', true);
      }

      const term = q.trim();
      if (term) builder = builder.ilike('search_text', `%${catalogSearchPattern(term)}%`);

      if (!storeOnly) {
        const after = cursor ? decodeCatalogCursor(cursor) : null;
        if (after) builder = builder.gt('registry_name', after);
      }

      const { data, error } = await builder;
      if (error) throw error;

      // A non-literal select is `GenericStringError` to PostgREST's typer; the
      // columns above are the contract, and the shapes below are the row types.
      const rows = (data ?? []) as unknown as McpCatalogListRow[];
      if (storeOnly) return { rows, nextCursor: null };

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];

      return {
        rows: page,
        nextCursor: hasMore && last ? encodeCatalogCursor(last.registry_name) : null,
      };
    },

    async listVerifiedAddresses(limit) {
      const { data, error } = await supabase
        .from(CATALOG_TABLE)
        .select(
          'registry_name, remote_url, remote_override, auth_mode, probed_at, blocked_at, status'
        )
        .eq('status', 'active')
        .is('blocked_at', null)
        .not('verified_at', 'is', null)
        .order('probed_at', { ascending: true, nullsFirst: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as McpCatalogAddressRecord[];
    },

    async getCatalogAddresses(registryNames) {
      if (registryNames.length === 0) return [];

      const found: McpCatalogAddressRecord[] = [];
      for (const batch of chunk(registryNames, CATALOG_LOOKUP_BATCH)) {
        const { data, error } = await supabase
          .from(CATALOG_TABLE)
          .select(
            'registry_name, remote_url, remote_override, auth_mode, probed_at, blocked_at, status'
          )
          .in('registry_name', batch);
        if (error) throw error;
        found.push(...((data ?? []) as McpCatalogAddressRecord[]));
      }
      return found;
    },

    async listAgentCandidates(limit, skip = []) {
      const passedOver = new Set(skip);
      // One window holds the page plus every row the page must pass over, so
      // filtering cannot come up short.
      const take = Math.min(limit + passedOver.size, CATALOG_AGENT_PAGE_MAX);
      const { data, error } = await supabase
        .from(CATALOG_TABLE)
        .select(
          'registry_name, title, title_override, description, name_ar, description_ar, remote_url, remote_override, status, verified_at, auth_mode, probe_auth_mode, connectable, connectable_reason, probed_at, icon_override, probe_icon_url, registry_icon_url'
        )
        .eq('status', 'active')
        .is('blocked_at', null)
        // Unverified first; within each group, the one measured longest ago.
        .order('verified_at', { ascending: true, nullsFirst: true })
        .order('probed_at', { ascending: true, nullsFirst: true })
        .order('registry_name', { ascending: true })
        .limit(take);
      if (error) throw error;
      const rows = (data ?? []) as unknown as McpCatalogListRow[];
      return rows
        .filter((row) => row.verified_at !== null || !passedOver.has(row.registry_name))
        .slice(0, limit);
    },

    async claimAgentCandidates(limit, leaseSeconds) {
      const { data, error } = await supabase.rpc('claim_mcp_catalog_probe_batch', {
        p_limit: limit,
        p_lease_seconds: leaseSeconds,
      });
      if (error) throw error;
      return (data ?? []) as unknown as McpCatalogClaimedRow[];
    },

    async listReadyAgentCandidates(limit) {
      const { data, error } = await supabase.rpc('list_mcp_catalog_probe_ready', {
        p_limit: limit,
      });
      if (error) throw error;
      return (data ?? []) as unknown as McpCatalogListRow[];
    },

    async settleCatalogProbeBatch(results) {
      const { data, error } = await supabase.rpc('settle_mcp_catalog_probe_batch', {
        p_results: results as unknown as Json,
      });
      if (error) throw error;
      return Number(data ?? 0);
    },

    async touchCatalogProbeQueue(registryName, state, nextProbeAt, outcome) {
      const { error } = await supabase.rpc('touch_mcp_catalog_probe_queue', {
        p_registry_name: registryName,
        p_state: state,
        p_next_probe_at: nextProbeAt,
        p_outcome: outcome,
      });
      if (error) throw error;
    },

    async catalogProbeQueueMetrics() {
      const { data, error } = await supabase.rpc('mcp_catalog_probe_queue_metrics');
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : null) as {
        due_count: number;
        oldest_eligible_at: string | null;
        arrivals_per_day: number;
        drained_per_day: number;
        last_drained_at: string | null;
        store_visible: number;
        unverified: number;
        trend: unknown;
      } | null;
      const trend = Array.isArray(row?.trend)
        ? (row?.trend as McpCatalogProbeQueueMetrics['trend'])
        : [];
      return {
        dueCount: Number(row?.due_count ?? 0),
        oldestEligibleAt: row?.oldest_eligible_at ?? null,
        arrivalsPerDay: Number(row?.arrivals_per_day ?? 0),
        drainedPerDay: Number(row?.drained_per_day ?? 0),
        lastDrainedAt: row?.last_drained_at ?? null,
        storeVisible: Number(row?.store_visible ?? 0),
        unverified: Number(row?.unverified ?? 0),
        trend,
      };
    },

    async catalogCoverage() {
      const admitted = () =>
        supabase
          .from(CATALOG_TABLE)
          .select('registry_name', { count: 'exact', head: true })
          .eq('status', 'active')
          .is('blocked_at', null)
          .eq('connectable', true);

      // A row is eligible when it has a mark from one of the three stored
      // sources and can be connected: the store's own admission plus a mark.
      const eligible = await admitted().or(
        'icon_override.not.is.null,probe_icon_url.not.is.null,registry_icon_url.not.is.null'
      );
      if (eligible.error) throw eligible.error;

      const published = await admitted().not('verified_at', 'is', null);
      if (published.error) throw published.error;

      return {
        eligible: eligible.count ?? 0,
        published: published.count ?? 0,
        waiting: (await latestSkips(1000)).length,
      };
    },

    listLatestSkips: latestSkips,
    listRecentSkips: recentSkipNames,

    async getCatalogRows(registryNames) {
      if (registryNames.length === 0) return [];

      const found: McpCatalogListRow[] = [];
      for (const batch of chunk(registryNames, CATALOG_LOOKUP_BATCH)) {
        const { data, error } = await supabase
          .from(CATALOG_TABLE)
          .select(CATALOG_LIST_COLUMNS)
          .in('registry_name', batch);
        if (error) throw error;
        found.push(...((data ?? []) as unknown as McpCatalogListRow[]));
      }
      return found;
    },

    async saveCatalogProbe(registryName, probe) {
      const { error } = await supabase
        .from(CATALOG_TABLE)
        .update({
          connectable: probe.connectable,
          connectable_reason: probe.reason,
          probe_auth_mode: probe.authMode,
          probed_at: probe.probedAt,
          // Always written, including `null`: a server that stopped publishing
          // a mark should fall back to the registry's icon, not keep a stale one.
          probe_icon_url: probe.iconUrl,
          probe_icon_mime: probe.iconMime,
        })
        .eq('registry_name', registryName);
      if (error) throw error;
    },

    async updateCatalogServer(registryName, patch) {
      const { error } = await supabase
        .from(CATALOG_TABLE)
        .update(patch)
        .eq('registry_name', registryName);
      if (error) throw error;
    },

    async setTitleOverrideIfEmpty(registryName, title) {
      const { error } = await supabase
        .from(CATALOG_TABLE)
        .update({ title_override: title })
        .eq('registry_name', registryName)
        .is('title_override', null);
      if (error) throw error;
    },

    async recordCatalogEvent(event) {
      const { error } = await supabase.from(CATALOG_EVENTS_TABLE).insert({
        registry_name: event.registryName,
        actor: event.actor,
        action: event.action,
        source: event.source,
        evidence: event.evidence,
      });
      if (error) throw error;
    },

    async latestCatalogVerifications(registryNames) {
      if (registryNames.length === 0) return [];

      const found: McpCatalogEventRecord[] = [];
      for (const batch of chunk(registryNames, CATALOG_LOOKUP_BATCH)) {
        const { data, error } = await supabase
          .from(CATALOG_LATEST_VERIFICATIONS_VIEW)
          .select('registry_name, actor, action, source, evidence, created_at')
          .in('registry_name', batch);
        if (error) throw error;
        found.push(...((data ?? []) as McpCatalogEventRecord[]));
      }
      return found;
    },

    async setIconOverrideIfEmpty(registryName, icon) {
      const { error } = await supabase
        .from(CATALOG_TABLE)
        .update({ icon_override: icon })
        .eq('registry_name', registryName)
        .is('icon_override', null);
      if (error) throw error;
    },

    async verifyLaunchSet(registryNames, verifiedAt) {
      if (registryNames.length === 0) return 0;

      const { data, error } = await supabase
        .from(CATALOG_TABLE)
        .update({ verified_at: verifiedAt })
        .in('registry_name', registryNames)
        .is('verified_at', null)
        .is('verification_withdrawn_at', null)
        .eq('status', 'active')
        .is('blocked_at', null)
        .select('registry_name');
      if (error) throw error;
      return (data ?? []).length;
    },

    async getCatalogSyncState() {
      const { data, error } = await supabase
        .from(CATALOG_SYNC_TABLE)
        .select('*')
        .eq('id', 'registry')
        .maybeSingle();
      if (error) throw error;

      const row = data as (McpCatalogSyncStateRecord & { id: string }) | null;
      return {
        cursor: row?.cursor ?? null,
        pass_started_at: row?.pass_started_at ?? null,
        pass_completed_at: row?.pass_completed_at ?? null,
        pass_rows: row?.pass_rows ?? 0,
        last_run_at: row?.last_run_at ?? null,
        last_run_rows: row?.last_run_rows ?? 0,
        last_run_completed: row?.last_run_completed ?? false,
        last_run_pages: row?.last_run_pages ?? null,
        last_error: row?.last_error ?? null,
      };
    },

    async saveCatalogSyncState(patch) {
      const { error } = await supabase
        .from(CATALOG_SYNC_TABLE)
        .upsert({ id: 'registry', ...patch }, { onConflict: 'id' });
      if (error) throw error;
    },

    async findLiveConnection(userId, registryName) {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .eq('user_id', userId)
        .eq('registry_name', registryName)
        .neq('status', 'revoked')
        .order('connected_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as McpConnectionRecord | null) ?? null;
    },

    async getConnection(userId, connectionId) {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .eq('user_id', userId)
        .eq('id', connectionId)
        .maybeSingle();
      if (error) throw error;
      return (data as McpConnectionRecord | null) ?? null;
    },

    async listConnections(userId) {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .eq('user_id', userId)
        .neq('status', 'revoked')
        .order('connected_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as McpConnectionRecord[];
    },

    async deleteConnection(userId, connectionId) {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .delete()
        .eq('user_id', userId)
        .eq('id', connectionId)
        .select('id');
      if (error) throw error;
      return (data ?? []).length > 0;
    },

    async setToolEnabled(connectionId, toolName, enabled) {
      const { data, error } = await supabase
        .from(TOOLS_TABLE)
        .update({ enabled })
        .eq('connection_id', connectionId)
        .eq('tool_name', toolName)
        .select('tool_name');
      if (error) throw error;
      return (data ?? []).length > 0;
    },

    async createConnection({ userId, registryName, serverUrl, displayName, authMode }) {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .insert({
          user_id: userId,
          registry_name: registryName,
          server_url: serverUrl,
          display_name: displayName,
          auth_mode: authMode,
        })
        .select()
        .single();
      if (error) throw error;
      return data as McpConnectionRecord;
    },

    async updateConnection(connectionId, patch) {
      const { error } = await supabase.from(CONNECTIONS_TABLE).update(patch).eq('id', connectionId);
      if (error) throw error;
    },

    async saveCredentials(input) {
      const { error } = await supabase.from(CREDENTIALS_TABLE).upsert(
        {
          connection_id: input.connectionId,
          authorization_server: input.authorizationServer,
          token_endpoint: input.tokenEndpoint,
          registration_kind: input.registrationKind,
          client_id: input.clientId,
          client_secret_enc: input.clientSecretEnc,
          access_token_enc: input.accessTokenEnc,
          refresh_token_enc: input.refreshTokenEnc,
          scope: input.scope,
          expires_at: input.expiresAt,
          metadata: input.metadata,
          // One credential per connection: a consent replaces a key the row may
          // have held, and vice versa (`saveApiKey` clears the other half).
          api_key_enc: null,
          api_key_header: null,
          api_key_prefix: null,
          issued_at: new Date().toISOString(),
          // The write that replaces the tokens is also the release of the
          // claim: whoever claimed the refresh is done with it either way, and
          // a claim left behind would make the next caller wait for the stale
          // window before it could refresh at all.
          refresh_claimed_at: null,
        },
        { onConflict: 'connection_id' }
      );
      if (error) throw error;
    },

    async getCredentials(connectionId) {
      const { data, error } = await supabase
        .from(CREDENTIALS_TABLE)
        .select('*')
        .eq('connection_id', connectionId)
        .maybeSingle();
      if (error) throw error;
      return (data as McpConnectionCredentialsRecord | null) ?? null;
    },

    async saveApiKey({ connectionId, apiKeyEnc, header, prefix }) {
      const { error } = await supabase.from(CREDENTIALS_TABLE).upsert(
        {
          connection_id: connectionId,
          api_key_enc: apiKeyEnc,
          api_key_header: header,
          api_key_prefix: prefix,
          // A key replaces any OAuth half the row held, and vice versa: one
          // credential per connection, never a mixture of two modes.
          authorization_server: null,
          token_endpoint: null,
          registration_kind: null,
          client_id: null,
          client_secret_enc: null,
          access_token_enc: null,
          refresh_token_enc: null,
          scope: null,
          expires_at: null,
          metadata: null,
          refresh_claimed_at: null,
        },
        { onConflict: 'connection_id' }
      );
      if (error) throw error;
    },

    async deleteCredentials(connectionId) {
      const { error } = await supabase
        .from(CREDENTIALS_TABLE)
        .delete()
        .eq('connection_id', connectionId);
      if (error) throw error;
    },

    async claimRefresh(connectionId, now, staleBefore) {
      // One statement: the filter is part of the write, so a second caller's
      // update matches no row and it learns that from an empty answer.
      const { data, error } = await supabase
        .from(CREDENTIALS_TABLE)
        .update({ refresh_claimed_at: now })
        .eq('connection_id', connectionId)
        .or(`refresh_claimed_at.is.null,refresh_claimed_at.lt.${staleBefore}`)
        .select()
        .maybeSingle();
      if (error) throw error;
      return (data as McpConnectionCredentialsRecord | null) ?? null;
    },

    async releaseRefresh(connectionId) {
      const { error } = await supabase
        .from(CREDENTIALS_TABLE)
        .update({ refresh_claimed_at: null })
        .eq('connection_id', connectionId);
      if (error) throw error;
    },

    async saveTools(connectionId, tools) {
      if (tools.length === 0) return;

      const seenAt = new Date().toISOString();
      const { error } = await supabase.from(TOOLS_TABLE).upsert(
        tools.map((tool) => ({
          connection_id: connectionId,
          tool_name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema as Json,
          read_only: tool.readOnly,
          last_seen_at: seenAt,
        })),
        { onConflict: 'connection_id,tool_name' }
      );
      if (error) throw error;
    },

    async listTools(connectionId) {
      const { data, error } = await supabase
        .from(TOOLS_TABLE)
        .select('*')
        .eq('connection_id', connectionId)
        .order('tool_name', { ascending: true });
      if (error) throw error;
      return (data ?? []) as McpConnectionToolRecord[];
    },

    async listToolEmbeddingHashes(connectionId) {
      const { data, error } = await supabase
        .from(APP_TOOL_EMBEDDING.table)
        .select('tool_name, model, source_hash')
        .eq('connection_id', connectionId);
      if (error) throw error;
      return (data ?? []) as McpToolEmbeddingHeld[];
    },

    async saveToolEmbeddings(rows) {
      if (rows.length === 0) return 0;

      const { error } = await supabase.from(APP_TOOL_EMBEDDING.table).upsert(
        rows.map((row) => ({
          connection_id: row.connectionId,
          tool_name: row.toolName,
          model: row.model,
          source_hash: row.sourceHash,
          // PostgREST carries a vector as `[0.1,0.2,…]`, which is exactly
          // `JSON.stringify` of the array a provider returned.
          embedding: JSON.stringify(row.embedding),
        })),
        { onConflict: 'connection_id,tool_name' }
      );
      if (error) throw error;
      return rows.length;
    },

    async nearestTools(connectionIds, embedding, limit) {
      if (connectionIds.length === 0) return [];

      const { data, error } = await supabase.rpc(APP_TOOL_EMBEDDING.nearestFunction, {
        p_connection_ids: connectionIds,
        p_query: JSON.stringify(embedding),
        p_limit: limit,
      });
      if (error) throw error;

      return (
        (data ?? []) as Array<{
          connection_id: string;
          tool_name: string;
          similarity: number;
        }>
      ).map((row) => ({
        connectionId: row.connection_id,
        toolName: row.tool_name,
        similarity: Number(row.similarity),
      }));
    },

    async listAllConnections() {
      const { data, error } = await supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .order('id', { ascending: true });
      if (error) throw error;
      return (data ?? []) as McpConnectionRecord[];
    },

    async listUsableTools(userId) {
      const { data: connections, error: connectionsError } = await supabase
        .from(CONNECTIONS_TABLE)
        .select('*')
        .eq('user_id', userId)
        .eq('enabled', true)
        .neq('status', 'revoked')
        // A connection waiting for the member's consent is not called: its
        // token is the one the provider already refused.
        .neq('status', 'needs_reauth')
        .order('id', { ascending: true });
      if (connectionsError) throw connectionsError;

      const rows = (connections ?? []) as McpConnectionRecord[];
      if (rows.length === 0) return [];

      const { data: tools, error: toolsError } = await supabase
        .from(TOOLS_TABLE)
        .select('*')
        .in(
          'connection_id',
          rows.map((row) => row.id)
        )
        .eq('enabled', true)
        .order('tool_name', { ascending: true });
      if (toolsError) throw toolsError;

      const byConnection = new Map(rows.map((row) => [row.id, row] as const));
      return ((tools ?? []) as McpConnectionToolRecord[]).flatMap((tool) => {
        const connection = byConnection.get(tool.connection_id);
        return connection ? [{ connection, tool }] : [];
      });
    },

    async saveAttempt(input) {
      const { error } = await supabase.from(ATTEMPTS_TABLE).insert({
        state_hash: input.stateHash,
        user_id: input.userId,
        registry_name: input.registryName,
        server_url: input.serverUrl,
        code_verifier_enc: input.codeVerifierEnc,
        redirect_uri: input.redirectUri,
        expires_at: input.expiresAt,
      });
      if (error) throw error;
    },

    async claimAttempt(stateHash, now) {
      // One statement: PostgREST returns the rows a `delete` removed, so the
      // row is claimed and consumed together and a replay finds nothing.
      const { data, error } = await supabase
        .from(ATTEMPTS_TABLE)
        .delete()
        .eq('state_hash', stateHash)
        .gt('expires_at', now)
        .select()
        .maybeSingle();
      if (error) throw error;
      return (data as McpConnectAttemptRecord | null) ?? null;
    },

    async getRegistration(authorizationServer, redirectUri) {
      const { data, error } = await supabase
        .from(REGISTRATIONS_TABLE)
        .select(
          'authorization_server, redirect_uri, client_id, client_secret_enc, registration_kind, scope'
        )
        .eq('authorization_server', authorizationServer)
        .eq('redirect_uri', redirectUri)
        .maybeSingle();
      if (error) throw error;
      return (data as McpClientRegistrationRecord | null) ?? null;
    },

    async saveRegistration(input) {
      const { error } = await supabase.from(REGISTRATIONS_TABLE).upsert(
        {
          authorization_server: input.authorization_server,
          redirect_uri: input.redirect_uri,
          client_id: input.client_id,
          client_secret_enc: input.client_secret_enc,
          registration_kind: input.registration_kind,
          scope: input.scope,
        },
        { onConflict: 'authorization_server,redirect_uri' }
      );
      if (error) throw error;
    },
  };
}
