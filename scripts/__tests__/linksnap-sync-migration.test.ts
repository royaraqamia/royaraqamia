import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { SYNC_TOMBSTONE_RETENTION_DAYS } from '@/shared/contracts/sync-page';

const MIGRATION = readFileSync(
  'supabase/migrations/20270325000000_linksnap_server_updated_at.sql',
  'utf8'
);

describe('LinkSnap sync cursor and tombstone retention migration (#2573)', () => {
  it('adds a server-owned cursor column with a trigger and the keyset index', () => {
    expect(MIGRATION).toContain('add column if not exists server_updated_at timestamptz');
    expect(MIGRATION).toContain('trg_short_links_server_updated_at');
    expect(MIGRATION).toContain('execute function public.touch_server_updated_at()');
    expect(MIGRATION).toContain('on public.short_links (user_id, server_updated_at, code)');
  });

  it('prunes only old tombstones on the server clock and matches the client window', () => {
    expect(MIGRATION).toContain('delete from public.short_links');
    expect(MIGRATION).toContain('where deleted_at is not null');
    expect(MIGRATION).toContain(
      `and server_updated_at < now() - interval '${SYNC_TOMBSTONE_RETENTION_DAYS} days'`
    );
    expect(MIGRATION).toContain("'linksnap-prune-tombstones'");
    expect(MIGRATION).toContain("interval '26 hours', 'linksnap'");
    expect(MIGRATION).toContain('select public.prune_linksnap_tombstones()');
  });
});
