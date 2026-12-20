import * as Sentry from '@sentry/nextjs';

import { runAfter } from '@/backend/config/after';
import { createDefaultMcpCatalogService } from '@/backend/config/mcp';
import { McpCatalogError } from '@/backend/services/mcp/marketplace/catalog-service';
import { MCP_CONNECTION_SERVER_COPY } from '@/backend/services/mcp/marketplace/connection-copy';
import { MCP_STORE_SERVER_COPY } from '@/backend/services/mcp/marketplace/store-copy';
import { isCronAuthorized } from '@/backend/shared/cron-auth';
import { logger } from '@/backend/shared/logger';
import { zodFieldErrors } from '@/backend/shared/zod-field-errors';
import type { AdminIdentity } from '@/backend/transport/admin-handler';
import {
  mapHandlerError,
  type BearerIdentity,
  type SessionIdentity,
} from '@/backend/transport/authenticated-handler';
import { NO_STORE } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import {
  McpCatalogAdminUpdateSchema,
  McpCatalogProbeSchema,
  McpCatalogSearchQuerySchema,
} from '@/shared/contracts/mcp-catalog';

/**
 * The catalogue's four doors (ADR-0155, phase 2 / #1223): the scheduled mirror,
 * the search a member reads, and the two acts an admin performs on a row.
 *
 * The controllers are thin on purpose. The sync's deadline, the probe's cache
 * and the takedown's semantics live in
 * `backend/services/mcp/marketplace/catalog-service.ts`; what happens here is
 * authorisation, parsing, and turning a failure into a sentence.
 */

/**
 * The token door's verifier, for the route descriptor (#2470). `CRON_SECRET` is
 * the only credential, as for every sweep; the seam owns the order and the 401.
 */
export function authenticateMcpCatalogCron(headers: Headers): BearerIdentity | null {
  return isCronAuthorized(headers) ? { userId: 'cron-mcp-catalog', userEmail: '' } : null;
}

/** The mirror. */
export async function syncMcpCatalog(): Promise<HttpResult> {
  try {
    const result = await createDefaultMcpCatalogService().sync();
    // A run that reached the end twice without closing its window is a failed
    // mirror, not a successful run with a note: the scheduled caller checks the
    // HTTP status, so it has to fail here too.
    if (result.error) {
      return jsonResult(500, { success: false, ...result }, { headers: NO_STORE });
    }
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    Sentry.captureException(error);
    return jsonResult(
      500,
      {
        success: false,
        error: error instanceof Error ? error.message : 'تعذّر تحديث المتجر',
      },
      { headers: NO_STORE }
    );
  }
}

/**
 * One page of the catalogue.
 *
 * The rows it draws are the rows worth measuring, so the page's unprobed rows are
 * probed **after** the answer is flushed: a member's search must not wait on five
 * strangers' servers, and the next look at the row has its verdict.
 */
export async function searchMcpCatalog(
  _identity: SessionIdentity,
  query: {
    q?: string | null;
    cursor?: string | null;
  }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = McpCatalogSearchQuerySchema.safeParse({
        q: query.q ?? '',
        cursor: query.cursor ?? null,
      });
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: parsed.error.issues[0]?.message ?? 'طلب غير صالح' },
          { headers: NO_STORE }
        );
      }

      const service = createDefaultMcpCatalogService();
      const page = await service.search(parsed.data);

      if (page.servers.length > 0) {
        runAfter(async () => {
          try {
            await service.probe(page.servers.map((row) => row.registryName));
          } catch (error) {
            logger.warn('MCP catalogue: background probe failed', { error: String(error) });
          }
        });
      }

      return jsonResult(200, { success: true, data: page }, { headers: NO_STORE });
    },
    { whenFailed: { success: false, error: MCP_STORE_SERVER_COPY.searchFailed } }
  );
}

/** The takedown list: every row, including the ones the store hides. */
export async function listMcpCatalogForAdmin(
  _identity: AdminIdentity,
  query: { q?: string | null; cursor?: string | null }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = McpCatalogSearchQuerySchema.safeParse({
        q: query.q ?? '',
        cursor: query.cursor ?? null,
      });
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' }, { headers: NO_STORE });
      }

      const page = await createDefaultMcpCatalogService().adminList(parsed.data);
      return jsonResult(200, { success: true, data: page }, { headers: NO_STORE });
    },
    { whenFailed: { success: false, error: MCP_STORE_SERVER_COPY.searchFailed } }
  );
}

/**
 * The registry's addresses for one row, fetched when the remote picker opens.
 * The list never selects the registry's own document: a page of 50 rows would
 * otherwise carry 45 KB of JSON nobody but the picker reads.
 */
export async function getMcpCatalogRemoteOptions(
  _identity: AdminIdentity,
  query: { registryName?: string | null }
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = McpCatalogProbeSchema.safeParse({
        registryName: query.registryName ?? '',
      });
      if (!parsed.success) {
        return jsonResult(400, { success: false, error: 'طلب غير صالح' }, { headers: NO_STORE });
      }

      const remoteOptions = await createDefaultMcpCatalogService().adminRemoteOptions(
        parsed.data.registryName
      );
      return jsonResult(200, { success: true, data: { remoteOptions } }, { headers: NO_STORE });
    },
    { whenFailed: { success: false, error: 'تعذّر تحميل عناوين السجل.' } }
  );
}

/** Measure one row now, so an admin does not have to reload the list and hope. */
export async function probeMcpCatalogRow(
  _identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = McpCatalogProbeSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          { success: false, error: parsed.error.issues[0]?.message ?? 'طلب غير صالح' },
          { headers: NO_STORE }
        );
      }

      const measured = await createDefaultMcpCatalogService().probe([parsed.data.registryName], {
        force: true,
      });
      return jsonResult(200, { success: true, data: { measured } }, { headers: NO_STORE });
    },
    { whenFailed: { success: false, error: 'تعذّر إكمال الفحص.' } }
  );
}

/** Block a row with a reason, undo a block, or correct the Arabic it shows. */
export async function updateMcpCatalogRow(
  identity: AdminIdentity,
  body: unknown
): Promise<HttpResult> {
  return mapHandlerError(
    async () => {
      const parsed = McpCatalogAdminUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResult(
          400,
          {
            success: false,
            error: parsed.error.issues[0]?.message ?? 'طلب غير صالح',
            fieldErrors: zodFieldErrors(parsed.error),
          },
          { headers: NO_STORE }
        );
      }

      try {
        await createDefaultMcpCatalogService().adminUpdate(parsed.data, {
          // The log names who acted: the admin's email, and the identity's id
          // only if a provider ever returns a session without one.
          actor: identity.userEmail || identity.userId,
        });
      } catch (error) {
        // A refusal with its own sentence is the admin's answer, not a 500: the
        // screen has to say why a row cannot be verified.
        if (error instanceof McpCatalogError) {
          return jsonResult(400, { success: false, error: error.message }, { headers: NO_STORE });
        }
        throw error;
      }
      return jsonResult(200, { success: true }, { headers: NO_STORE });
    },
    { whenFailed: { success: false, error: MCP_CONNECTION_SERVER_COPY.saveFailed } }
  );
}
