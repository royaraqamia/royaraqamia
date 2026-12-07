import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import {
  createMcpMarketplaceRepository,
  type McpCatalogUpsertRow,
} from '@/backend/repositories/mcp/marketplace-repository';

/**
 * The mirror's write path, tested at the seam that decides whether to write at
 * all (#2196). A sync over an unchanged registry must produce one insert and
 * zero updates: that is the property the storage finding was about, and it is
 * visible here because the repository is the only code that knows the database.
 */

type StoredRow = Record<string, unknown>;

function makeClient(state: { rows: StoredRow[] }) {
  const upserts: Array<{ table: string; payload: unknown; options: unknown }> = [];
  const updates: Array<{ table: string; patch: unknown; names: string[] }> = [];
  const rpcs: Array<{ name: string; args: unknown }> = [];

  const client = {
    from(table: string) {
      return {
        select: () => ({
          in: async () => ({ data: state.rows, error: null }),
          eq: () => ({
            maybeSingle: async () => ({ data: state.rows[0] ?? null, error: null }),
          }),
        }),
        upsert: async (payload: unknown, options: unknown) => {
          upserts.push({ table, payload, options });
          return { error: null };
        },
        update: (patch: unknown) => ({
          in: async (_column: string, names: string[]) => {
            updates.push({ table, patch, names });
            return { error: null };
          },
        }),
        delete: () => ({
          neq: async () => ({ error: null }),
        }),
      };
    },
    rpc: async (name: string, args?: unknown) => {
      rpcs.push({ name, args });
      return { data: 2, error: null };
    },
  };

  return {
    client: client as unknown as SupabaseClient<Database>,
    upserts,
    updates,
    rpcs,
  };
}

function row(overrides: Partial<McpCatalogUpsertRow> = {}): McpCatalogUpsertRow {
  return {
    registryName: 'com.example/mcp',
    title: 'Example',
    description: 'An example server',
    version: '1.0.0',
    remoteUrl: 'https://mcp.example.com/mcp',
    iconUrl: null,
    iconMime: null,
    status: 'active',
    publishedAt: '2026-11-01T00:00:00.000Z',
    registryUpdatedAt: '2026-11-01T00:00:00.000Z',
    remotes: [
      { type: 'streamable-http', url: 'https://mcp.example.com/mcp' },
      { type: 'sse', url: 'https://sse.example.com/sse' },
    ],
    ...overrides,
  };
}

/** The row as PostgREST reads it back: `+00:00` stamps, jsonb key order. */
function stored(overrides: StoredRow = {}): StoredRow {
  return {
    registry_name: 'com.example/mcp',
    title: 'Example',
    description: 'An example server',
    version: '1.0.0',
    remote_url: 'https://mcp.example.com/mcp',
    remote_override: null,
    status: 'active',
    published_at: '2026-11-01T00:00:00+00:00',
    registry_updated_at: '2026-11-01T00:00:00+00:00',
    registry_icon_url: null,
    registry_icon_mime: null,
    auth_mode: 'oauth',
    remotes: [
      { url: 'https://mcp.example.com/mcp', type: 'streamable-http' },
      { url: 'https://sse.example.com/sse', type: 'sse' },
    ],
    ...overrides,
  };
}

describe('upsertCatalogServers', () => {
  it('inserts a row it has never seen, and clears the verdict it never measured', async () => {
    const { client, upserts } = makeClient({ rows: [] });
    const repo = createMcpMarketplaceRepository(client);

    await repo.upsertCatalogServers([row()]);

    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.table).toBe('mcp_catalog_servers');
    expect(upserts[0]?.options).toEqual({ onConflict: 'registry_name' });
    expect(upserts[0]?.payload).toEqual([
      expect.objectContaining({
        registry_name: 'com.example/mcp',
        remote_url: 'https://mcp.example.com/mcp',
        remotes: row().remotes,
        connectable: null,
        probed_at: null,
        fetched_at: expect.any(String),
      }),
    ]);
  });

  it('writes nothing at all when the registry says what the projection already says', async () => {
    const state = { rows: [] as StoredRow[] };
    const { client, upserts } = makeClient(state);
    const repo = createMcpMarketplaceRepository(client);

    await repo.upsertCatalogServers([row()]);
    // What the first write leaves behind, as the next sync reads it.
    state.rows = [stored()];
    await repo.upsertCatalogServers([row()]);

    expect(upserts).toHaveLength(1);
  });

  it('writes the rows whose content changed, and only those', async () => {
    const { client, upserts } = makeClient({
      rows: [stored(), stored({ registry_name: 'com.example/other', title: 'Old title' })],
    });
    const repo = createMcpMarketplaceRepository(client);

    await repo.upsertCatalogServers([
      row(),
      row({ registryName: 'com.example/other', title: 'New title' }),
    ]);

    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.payload).toEqual([
      expect.objectContaining({ registry_name: 'com.example/other', title: 'New title' }),
    ]);
  });

  it('clears the verdict when the address moved, and keeps it when only the text did', async () => {
    const moved = makeClient({
      rows: [stored({ remote_url: 'https://old.example.com/mcp' })],
    });
    await createMcpMarketplaceRepository(moved.client).upsertCatalogServers([row()]);

    expect(moved.upserts[0]?.payload).toEqual([
      expect.objectContaining({
        connectable: null,
        connectable_reason: null,
        probed_at: null,
        probe_icon_url: null,
        probe_icon_mime: null,
      }),
    ]);

    const retitled = makeClient({ rows: [stored()] });
    await createMcpMarketplaceRepository(retitled.client).upsertCatalogServers([
      row({ description: 'A better description' }),
    ]);

    expect(retitled.upserts[0]?.payload).toEqual([
      expect.objectContaining({ description: 'A better description' }),
    ]);
    expect(retitled.upserts[0]?.payload).not.toEqual([
      expect.objectContaining({ connectable: null }),
    ]);
  });

  it('follows an admin override: the registry moving its own entry is not a move', async () => {
    const { client, upserts } = makeClient({
      rows: [
        stored({
          remote_url: 'https://old.example.com/mcp',
          remote_override: 'https://pinned.example.com/mcp',
        }),
      ],
    });

    await createMcpMarketplaceRepository(client).upsertCatalogServers([row()]);

    // The effective address did not move, so the verdict this write carries is
    // whatever the payload says (nothing) rather than a cleared one.
    expect(upserts[0]?.payload).toEqual([
      expect.objectContaining({
        registry_name: 'com.example/mcp',
        remote_url: 'https://mcp.example.com/mcp',
      }),
    ]);
    expect((upserts[0]?.payload as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
      'connectable'
    );
  });
});

describe('the pass’s membership and retention', () => {
  it('records seen names idempotently, in batches', async () => {
    const { client, upserts } = makeClient({ rows: [] });
    const repo = createMcpMarketplaceRepository(client);

    await repo.addSeenCatalogServers(['a', 'b']);

    expect(upserts).toEqual([
      {
        table: 'mcp_catalog_sync_seen',
        payload: [{ registry_name: 'a' }, { registry_name: 'b' }],
        options: { onConflict: 'registry_name', ignoreDuplicates: true },
      },
    ]);
  });

  it('retires unseen names in one statement, not one request per row', async () => {
    const { client, rpcs } = makeClient({ rows: [] });
    const repo = createMcpMarketplaceRepository(client);

    await expect(repo.retireUnseenCatalogServers()).resolves.toBe(2);

    expect(rpcs).toEqual([{ name: 'mcp_catalog_retire_unseen', args: undefined }]);
  });

  it('stamps the retirement clock when the registry retires a row', async () => {
    const { client, updates } = makeClient({ rows: [] });
    const repo = createMcpMarketplaceRepository(client);

    await repo.retireCatalogServers(['com.example/gone']);

    expect(updates).toEqual([
      {
        table: 'mcp_catalog_servers',
        patch: { status: 'deleted', deleted_at: expect.any(String) },
        names: ['com.example/gone'],
      },
    ]);
  });

  it('asks the database to sweep a retired row after the retention window', async () => {
    const { client, rpcs } = makeClient({ rows: [] });
    const repo = createMcpMarketplaceRepository(client);

    await expect(repo.sweepRetiredCatalogServers(30)).resolves.toBe(2);

    expect(rpcs).toEqual([{ name: 'mcp_catalog_sweep_retired', args: { p_retain_days: 30 } }]);
  });
});
