import { z } from 'zod';

import {
  MCP_AUTH_MODES,
  MCP_CATALOG_CURSOR_MAX_LENGTH,
  MCP_CATALOG_SEARCH_MAX_LENGTH,
} from './mcp-catalog-constants';
export * from './mcp-catalog-constants';
/**
 * The catalogue the marketplace reads: the mirror of
 * `registry.modelcontextprotocol.io` (ADR-0155, ADR-0162,
 * `docs/specs/mcp-marketplace.md`).
 *
 * The registry is the source, not the store. Every active remote row is mirrored
 * so an admin can find it, but the member's store draws only rows that are
 * **verified** (an admin vouched for them) **and** connectable (the probe
 * measured OAuth metadata and dynamic registration) **and** active, unblocked,
 * and marked with a brand. The mirror is the haystack; the store is the curated
 * list.
 *
 * Two shapes live here, deliberately apart:
 *
 * - **A member's row** is what the screen draws: the server's own name, its
 *   description (ours if an admin wrote one, the registry's until then), its
 *   brand mark, and the fact that it is verified. It does not carry `remote_url`:
 *   the address is public data, but a client that knows it can try to reach a
 *   stranger's server directly, and the one module allowed to open that socket
 *   is ours.
 * - **An admin's row** is the curation list: it adds the registry's own status,
 *   the address, when the verdict was measured, and the block.
 */

/**
 * Why a row cannot be connected, as a code rather than a sentence: the stored
 * row is evidence, the sentence is copy, and a code survives a reworded screen.
 */
export const McpCatalogConnectReasonSchema = z.enum([
  /** No usable `/.well-known/oauth-protected-resource` / authorization metadata. */
  'no_metadata',
  /** Publishes metadata but no `registration_endpoint`: pre-registered clients only. */
  'no_registration',
  /** The egress policy refused the host at probe time. */
  'blocked',
  /** The server did not answer inside the probe's ceiling. */
  'unreachable',
  /**
   * The row is published as no-auth, but the server refused an unauthenticated
   * call (#1269). The repair is an admin's: switch the row to `api_key` (or
   * `oauth`) once the measurement names what the server wants.
   */
  'needs_credentials',
]);

export type McpCatalogConnectReason = z.infer<typeof McpCatalogConnectReasonSchema>;

export const McpAuthModeSchema = z.enum(MCP_AUTH_MODES);

export type McpAuthMode = z.infer<typeof McpAuthModeSchema>;

/** What the last probe observed, or `null` when it could not tell. */
export const McpProbeAuthModeSchema = McpAuthModeSchema.nullable();

/**
 * Why a catalogue row waits for a person (#1293, half 3). A category rather
 * than prose, so «بانتظار إنسان» can count it and a run can recognise the same
 * reason on its next pass.
 */
export const McpCatalogWaitReasonSchema = z.enum([
  /** No mark from any of the allowed sources. */
  'no_mark',
  /** No dynamic registration, and no reviewed client for this provider. */
  'no_registration',
  /** A measured check failed for a reason the next run may clear. */
  'check_failed',
  /** A shipped SVG is waiting for its batched pull request to merge. */
  'repo_pr_pending',
]);

export type McpCatalogWaitReason = z.infer<typeof McpCatalogWaitReasonSchema>;

/** One row on the wait list: what it is, why it waits, and since when. */
export const McpCatalogWaitingRowSchema = z.object({
  registryName: z.string().min(1),
  title: z.string().nullable(),
  iconUrl: z.string().nullable(),
  reason: McpCatalogWaitReasonSchema,
  detail: z.string().nullable(),
  at: z.string(),
});

export type McpCatalogWaitingRow = z.infer<typeof McpCatalogWaitingRowSchema>;

/**
 * The three numbers the console header and the run summary draw (#1293): a
 * target nobody can measure is not a target.
 */
export const McpCatalogCoverageSchema = z.object({
  /** Active, unblocked, connectable, and carrying a mark. */
  eligible: z.number().int().nonnegative(),
  /** Eligible and admitted: `verified_at` set, which is the publish switch. */
  published: z.number().int().nonnegative(),
  /** The newest event for the row is a skip: it waits for a person. */
  waiting: z.number().int().nonnegative(),
});

export type McpCatalogCoverage = z.infer<typeof McpCatalogCoverageSchema>;

/** A catalogue row as the marketplace draws it. */
export const McpCatalogRowSchema = z.object({
  registryName: z.string().min(1),
  /** The server's own name, in Latin: a brand is not transliterated. */
  title: z.string().nullable(),
  /** The Arabic override when an admin wrote one, the registry's text until then. */
  description: z.string().nullable(),
  /** The Arabic name an admin may add; the row still shows `title` beside it. */
  nameAr: z.string().nullable(),
  /** The brand mark, proxied by us; `null` draws a monogram. */
  iconUrl: z.string().nullable(),
  /**
   * The admin's vouch. The store draws only verified rows that are also
   * connectable, so a member never meets a row we have not stood behind.
   */
  verified: z.boolean(),
  /** Lower sorts earlier; `null` is "not featured". */
  featuredRank: z.number().int().nullable(),
  /**
   * `null` means nobody has probed this server yet — a third state, not a
   * "no". The store hides it; the Admin Console says «لم نتحقق بعد» and lets the
   * admin probe again.
   */
  connectable: z.boolean().nullable(),
  connectableReason: McpCatalogConnectReasonSchema.nullable(),
  /**
   * How the row is linked (#1269): the consent flow, no credentials at all, or a
   * key the member supplies. An admin's decision; the store says what the row
   * needs before a tap.
   */
  authMode: McpAuthModeSchema,
  /** What the last probe measured, beside the decision; `null` is "not measured". */
  probeAuthMode: McpProbeAuthModeSchema,
  publishedAt: z.string().nullable(),
  /**
   * The permissions we will ask this server for, in its own names, so the sheet
   * can say what the consent screen will contain before the member leaves
   * (#1230). Empty means the row carries no measured set: the provider's own
   * default is the grant, and the sheet says that instead of a list.
   *
   * It is the *ask*, not the grant: the flow drops a scope the provider no
   * longer advertises, so the granted set can be a subset.
   */
  requestedScopes: z.array(z.string()),
});

export type McpCatalogRow = z.infer<typeof McpCatalogRowSchema>;

export const McpCatalogPageSchema = z.object({
  servers: z.array(McpCatalogRowSchema),
  /** `null` is the last page. */
  nextCursor: z.string().nullable(),
});

export type McpCatalogPage = z.infer<typeof McpCatalogPageSchema>;

/**
 * The envelope `GET /api/mcp/marketplace/servers` answers (#1256).
 *
 * It is here because the app decodes this route (#1256): the page's own API
 * module reads `result.data` from a hand-written type, and a generated one is
 * what keeps the app from reading a field the route stopped sending.
 */
export const McpCatalogPageResultSchema = z.object({
  success: z.boolean(),
  data: McpCatalogPageSchema,
  error: z.string().optional(),
});

export type McpCatalogPageResult = z.infer<typeof McpCatalogPageResultSchema>;

/**
 * The search query. A blank term is the whole catalogue in registry order, which
 * is what a member browsing without a word should see.
 */
export const McpCatalogSearchQuerySchema = z.object({
  q: z.string().trim().max(MCP_CATALOG_SEARCH_MAX_LENGTH, 'مصطلح البحث طويل').default(''),
  cursor: z
    .string()
    .trim()
    .max(MCP_CATALOG_CURSOR_MAX_LENGTH, 'مؤشر التصفّح غير صالح')
    .nullable()
    .transform((value) => value || null),
});

export type McpCatalogSearchQuery = z.infer<typeof McpCatalogSearchQuerySchema>;

/** One address the registry publishes for a row, so an admin can pick it. */
export const McpCatalogRemoteOptionSchema = z.object({
  /** The `remotes[]` entry's URL, verbatim. */
  url: z.string().min(1),
  /** `streamable-http`, `sse`, or whatever else the publisher declared. */
  type: z.string().min(1),
});

export type McpCatalogRemoteOption = z.infer<typeof McpCatalogRemoteOptionSchema>;

/**
 * The newest act the log holds for a row: the date and the actor the Admin
 * Console draws beside the state (#1293).
 *
 * `null` is honest: a row the launch seed published before the log existed has
 * a date but nobody the log can name, and inventing an actor would be worse than
 * saying so.
 */
export const McpCatalogLastVerificationSchema = z.object({
  /** What happened: published after the checks passed, or taken back out. */
  action: z.enum(['verify', 'withdraw']),
  /** An admin's email, or `agent:mcp-catalog`. */
  actor: z.string().min(1),
  at: z.string(),
});

export type McpCatalogLastVerification = z.infer<typeof McpCatalogLastVerificationSchema>;

/** A catalogue row as the Admin Console draws it, takedown included. */
export const McpCatalogAdminRowSchema = McpCatalogRowSchema.extend({
  /** The address the mirror keeps: the first remote the policy accepted. */
  remoteUrl: z.string(),
  /**
   * Who we are at this provider: `static` when the row carries a client we
   * registered by hand (#1229), `dcr` when the flow registers itself. The admin
   * needs it because a static row can be connectable without publishing a
   * `registration_endpoint`, and verification asks about connectability.
   */
  registrationKind: z.enum(['dcr', 'static']),
  /**
   * The admin's choice of remote, when it differs from the registry's first
   * accepted one. `null` means "follow the registry", which is the sync's job.
   */
  remoteOverride: z.string().nullable(),
  /** The Latin name an admin wrote; `title` already falls back to it. */
  titleOverride: z.string().nullable(),
  /**
   * The mark the row draws: a path we ship (`/brand/mcp/...`) or an https URL an
   * admin pasted from the publisher's own brand page. `null` follows the two
   * measured sources.
   */
  iconOverride: z.string().nullable(),
  /** The override as stored, so the field can be edited rather than only shown. */
  descriptionAr: z.string().nullable(),
  /**
   * Where an `api_key` row's key goes, as the server documents it: the header
   * name and the scheme it is prefixed with (`Authorization` + `Bearer` for
   * Postman; `X-API-Key` with no prefix for servers that take it bare). `null`
   * follows the default, `Authorization` with a `Bearer` prefix.
   */
  apiKeyHeader: z.string().nullable(),
  apiKeyPrefix: z.string().nullable(),
  /** The registry's own status: `active`, `deprecated`, `deleted`. */
  status: z.string(),
  version: z.string().nullable(),
  iconMime: z.string().nullable(),
  blocked: z.boolean(),
  blockedReason: z.string().nullable(),
  /** When the verdict was measured, or `null` if it never was. */
  probedAt: z.string().nullable(),
  /** When an admin approved it for the store, or `null` if nobody has. */
  verifiedAt: z.string().nullable(),
  /**
   * The newest verify or withdraw in the append-only log. The console draws
   * this date and actor beside the state; the launch seed's rows predate the
   * log and answer `null` rather than a made-up name.
   */
  lastVerification: McpCatalogLastVerificationSchema.nullable(),
  fetchedAt: z.string(),
});

export type McpCatalogAdminRow = z.infer<typeof McpCatalogAdminRowSchema>;

export const McpCatalogAdminPageSchema = z.object({
  servers: z.array(McpCatalogAdminRowSchema),
  nextCursor: z.string().nullable(),
  /** The header's eligible / published / waiting counts. */
  coverage: McpCatalogCoverageSchema,
  /** The rows the agent could not publish, newest skip first. */
  waiting: z.array(McpCatalogWaitingRowSchema),
});

export type McpCatalogAdminPage = z.infer<typeof McpCatalogAdminPageSchema>;

/**
 * The registry's addresses for one row, read only when the remote picker opens.
 * Keeping them out of the list stops a 50-row page carrying the picker's lists
 * in a response nobody draws them in.
 */
export const McpCatalogRemoteOptionsSchema = z.object({
  remoteOptions: z.array(McpCatalogRemoteOptionSchema),
});

export type McpCatalogRemoteOptions = z.infer<typeof McpCatalogRemoteOptionsSchema>;

/**
 * The two acts the console performs on one row: block it with a reason, or
 * correct the Arabic a member reads. One body for both, because both are edits
 * to the same row and an admin may make them together.
 *
 * `blocked: false` clears the reason as well — a block without a reason is the
 * state this endpoint exists to make impossible.
 */
export const McpCatalogAdminUpdateSchema = z
  .object({
    registryName: z.string().trim().min(1).max(200),
    blocked: z.boolean().optional(),
    blockedReason: z.string().trim().max(500).nullable().optional(),
    nameAr: z.string().trim().max(120).nullable().optional(),
    /** The Latin name the store draws, when the registry has none or a worse one. */
    titleOverride: z.string().trim().max(120).nullable().optional(),
    /** A shipped path (`/brand/...`) or an https URL the publisher serves. */
    iconOverride: z.string().trim().max(500).nullable().optional(),
    descriptionAr: z.string().trim().max(1000).nullable().optional(),
    /** The store's admission rule; the service refuses a row not measured connectable. */
    verified: z.boolean().optional(),
    featuredRank: z.number().int().min(0).max(999999).nullable().optional(),
    /**
     * The address the probe measures and the connect flow opens, or `null` to
     * follow the remote the registry's first accepted entry names. The service
     * holds it to the egress policy; the schema only bounds the size.
     */
    remoteOverride: z.string().trim().max(2048).nullable().optional(),
    /**
     * How the row is linked (#1269). Changing it changes what the probe measures,
     * so the service clears the verdict in the same write; the row reads
     * «لم نتحقق بعد» until «فحص الآن» runs.
     */
    authMode: McpAuthModeSchema.optional(),
    /** The header an `api_key` row sends, and the scheme it prefixes the key with. */
    apiKeyHeader: z.string().trim().max(60).nullable().optional(),
    apiKeyPrefix: z.string().trim().max(40).nullable().optional(),
  })
  .refine((body) => body.blocked !== true || (body.blockedReason ?? '').length > 0, {
    message: 'سبب الإيقاف مطلوب',
    path: ['blockedReason'],
  });

export type McpCatalogAdminUpdate = z.infer<typeof McpCatalogAdminUpdateSchema>;

/** One row to measure now, from the Admin Console. */
export const McpCatalogProbeSchema = z.object({
  registryName: z.string().trim().min(1).max(200),
});

export type McpCatalogProbe = z.infer<typeof McpCatalogProbeSchema>;
