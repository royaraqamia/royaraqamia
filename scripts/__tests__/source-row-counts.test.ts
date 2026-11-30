import { describe, expect, it } from 'vitest';

import { TRACKED_TABLES } from '../backup-contract.mjs';
import { fetchSourceCounts, normalizeCounts, sourceCountsSql } from '../source-row-counts.mjs';

const rows = TRACKED_TABLES.map((table, index) => ({
  table_name: table,
  row_count: String(index + 1),
}));

describe('live source row counts (#1700)', () => {
  it('builds one schema-qualified SELECT per tracked table', () => {
    const sql = sourceCountsSql();
    expect(sql).toContain('count(*)::bigint as row_count from "public"."users"');
    expect(sql).toContain(
      'count(*)::bigint as row_count from "supabase_migrations"."schema_migrations"'
    );
    expect(sql.match(/union all/g)).toHaveLength(TRACKED_TABLES.length - 1);
    expect(sql).not.toContain(';');
  });

  it('refuses an unsafe table name from the contract', () => {
    expect(() => sourceCountsSql(['public.users; drop table public.users'])).toThrow(
      /unsafe table name/
    );
  });

  it('normalizes the endpoint array and its data envelope', () => {
    expect((normalizeCounts(rows) as Record<string, number>)['public.users']).toBe(1);
    expect(
      (normalizeCounts({ data: rows }) as Record<string, number>)['public.notifications']
    ).toBe(2);
    expect(
      (normalizeCounts({ result: rows }) as Record<string, number>)['public.chat_attachments']
    ).toBe(4);
  });

  it('fails closed when the source omits a tracked table', () => {
    expect(() => normalizeCounts(rows.slice(1))).toThrow('public.users: absent from source counts');
  });

  it('posts a fixed SELECT with the scoped token and no database password', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const counts = (await fetchSourceCounts({
      token: 'scoped-token',
      projectRef: 'production-ref',
      fetchImpl: async (url, init) => {
        seen.url = String(url);
        seen.init = init;
        return { ok: true, status: 201, json: async () => rows } as Response;
      },
    })) as Record<string, number>;

    expect(counts['public.chat_attachments']).toBe(4);
    expect(seen.url).toBe('https://api.supabase.com/v1/projects/production-ref/database/query');
    const init = seen.init;
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer scoped-token');
    const body = JSON.parse(String(init?.body));
    expect(body.query).toBe(sourceCountsSql());
    expect(body.parameters).toEqual([]);
    expect(body.read_only).toBe(false);
    expect(JSON.stringify(init)).not.toContain('password');
  });

  it('fails closed on an error response', async () => {
    await expect(
      fetchSourceCounts({
        token: 'scoped-token',
        projectRef: 'production-ref',
        fetchImpl: async () =>
          ({
            ok: false,
            status: 403,
            statusText: 'Forbidden',
            text: async () => 'denied',
          }) as Response,
      })
    ).rejects.toThrow('403 Forbidden');
  });
});
