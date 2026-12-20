import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { POST_BODY_MAX } from '@/shared/contracts/community-constants';
import { SYNC_TOMBSTONE_RETENTION_DAYS } from '@/shared/contracts/sync-page';

const MIGRATION = readFileSync(
  'supabase/migrations/20270330000000_blogpress_server_updated_at.sql',
  'utf8'
);

describe('BlogPress sync cursor and tombstone retention migration (#2630)', () => {
  it('adds a server-owned cursor column with a trigger and the keyset index', () => {
    expect(MIGRATION).toContain('add column if not exists server_updated_at timestamptz');
    expect(MIGRATION).toContain('trg_posts_server_updated_at');
    expect(MIGRATION).toContain('execute function public.touch_server_updated_at()');
    expect(MIGRATION).toContain('on public.posts (author_id, server_updated_at, id)');
  });

  it('bounds post content with a check matching POST_BODY_MAX', () => {
    expect(MIGRATION).toContain('posts_content_max_length');
    expect(MIGRATION).toContain(`char_length(content) <= ${POST_BODY_MAX}`);
    expect(POST_BODY_MAX).toBeLessThan(1024 * 1024);
  });

  it('prunes only old tombstones on the server clock and matches the client window', () => {
    expect(MIGRATION).toContain('delete from public.posts');
    expect(MIGRATION).toContain('where deleted_at is not null');
    expect(MIGRATION).toContain(
      `and server_updated_at < now() - interval '${SYNC_TOMBSTONE_RETENTION_DAYS} days'`
    );
    expect(MIGRATION).toContain("'blogpress-prune-tombstones'");
    expect(MIGRATION).toContain("interval '26 hours', 'blogpress'");
    expect(MIGRATION).toContain('select public.prune_blogpress_tombstones()');
  });
});
