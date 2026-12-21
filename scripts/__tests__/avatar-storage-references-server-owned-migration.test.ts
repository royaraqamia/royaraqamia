import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The server-owned avatar storage references (#2683).
 *
 * There is no local Supabase stack in this checkout, so the migration is the
 * production code path and these assertions read it: `authenticated` may not
 * write either `avatar_url` column through the Data API, while the member's
 * other columns and the service role stay untouched. The generated grants
 * baseline records the same boundary.
 */

const MIGRATION = 'supabase/migrations/20270333000000_avatar_storage_references_server_owned.sql';
const SQL = readFileSync(resolve(process.cwd(), MIGRATION), 'utf8');
const BASELINE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'security/grant-baseline.json'), 'utf8')
) as {
  relations: Record<
    string,
    {
      anon: string[];
      authenticated: string[];
      columns?: Record<string, { authenticated: string[] }>;
    }
  >;
};

/** Comments stripped so prose about a rule cannot satisfy a pin for it. */
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

describe('avatar storage references are server-owned (#2683)', () => {
  it('revokes the avatar column from the member update grant on users', () => {
    expect(flat).toContain('revoke update (avatar_url) on public.users from authenticated');
    expect(flat).not.toMatch(/grant\s+update\s*\([^)]*avatar_url[^)]*\)\s+on\s+public\.users/);
  });

  it('replaces the table-wide assistant identity write grants with non-avatar columns', () => {
    expect(flat).toContain(
      'revoke insert, update on public.assistant_identities from authenticated'
    );
    // The table-wide select/delete stay; the insert/update are column-scoped.
    expect(flat).toMatch(
      /grant insert\s*\([^)]*\)\s*on public\.assistant_identities to authenticated/
    );
    expect(flat).toMatch(
      /grant update\s*\([^)]*\)\s*on public\.assistant_identities to authenticated/
    );
    expect(flat).not.toMatch(/grant[^;]*avatar_url[^;]*on public\.assistant_identities/);
    for (const column of [
      'user_id',
      'assistant_key',
      'name',
      'avatar_variant',
      'tone',
      'note',
      'created_at',
      'updated_at',
      'voice',
    ]) {
      expect(flat).toContain(column);
    }
  });

  it('records the narrowed grants in the baseline', () => {
    expect(BASELINE.relations.users?.columns?.avatar_url).toBeUndefined();
    expect(BASELINE.relations.users?.columns?.name?.authenticated).toEqual(['UPDATE']);
    expect(BASELINE.relations.assistant_identities?.authenticated).toEqual(['DELETE', 'SELECT']);
    expect(BASELINE.relations.assistant_identities?.columns?.avatar_url).toBeUndefined();
    expect(BASELINE.relations.assistant_identities?.columns?.voice?.authenticated).toEqual([
      'INSERT',
      'UPDATE',
    ]);
  });

  it('documents its rollback', () => {
    expect(SQL).toContain('grant update (avatar_url) on public.users to authenticated');
    expect(SQL).toContain(
      'grant select, insert, update, delete on public.assistant_identities to authenticated'
    );
  });
});
