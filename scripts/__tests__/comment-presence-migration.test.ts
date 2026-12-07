import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

/** The RLS boundary of a private Realtime topic lives in SQL, not in the client. */

const MIGRATION = resolve(
  process.cwd(),
  'supabase/migrations/20270219000000_comment_presence_channel.sql'
);

const sql = readFileSync(MIGRATION, 'utf8');
const code = sql.replace(/--[^\n]*/g, ' ');

describe('comment presence migration', () => {
  it('parses only comment-presence topics with a post UUID', () => {
    expect(code).toMatch(/\^comment-presence:\[0-9a-f\]\{8\}/i);
    expect(code).toMatch(/split_part\(p_topic, ':', 2\)::uuid/i);
    expect(code).toMatch(/immutable/i);
  });

  it('admits only a published, community-visible, live post', () => {
    expect(code).toMatch(/security definer/i);
    expect(code).toMatch(/set search_path = ''/i);
    expect(code).toMatch(/p\.status = 'published'/i);
    expect(code).toMatch(/p\.community_visible/i);
    expect(code).toMatch(/p\.deleted_at is null/i);
    expect(code).toMatch(/p\.published_at <= now\(\)/i);
  });

  it('admits signed-in members on both directions of the channel', () => {
    expect(code).toMatch(/for select\s+to authenticated/i);
    expect(code).toMatch(/for insert\s+to authenticated/i);
    expect(code).toMatch(/realtime\.messages\.extension = 'broadcast'/i);
    expect(code).toMatch(/private\.comment_presence_post\(\(select realtime\.topic\(\)\)\)/i);
    expect(code).not.toMatch(/to anon/i);
  });

  it('keeps the helpers off public and anon roles', () => {
    expect(code).toMatch(
      /revoke\s+all\s+on\s+function\s+private\.comment_presence_post\(text\)\s+from\s+public, anon/i
    );
    expect(code).toMatch(
      /revoke\s+all\s+on\s+function\s+private\.comment_can_see_post\(uuid\)\s+from\s+public, anon, authenticated/i
    );
  });
});
