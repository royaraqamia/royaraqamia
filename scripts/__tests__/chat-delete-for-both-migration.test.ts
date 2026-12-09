import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

const MIGRATION = resolve(
  process.cwd(),
  'supabase/migrations/20270224000000_chat_delete_for_both_sides.sql'
);
const sql = readFileSync(MIGRATION, 'utf8');

describe('chat delete for both sides', () => {
  it('is one security-definer gate, executable by a signed-in member', () => {
    expect(sql).toMatch(/create or replace function public\.tombstone_chat_message/i);
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/grant execute on function public\.tombstone_chat_message\(uuid\)/i);
    expect(sql).toMatch(/revoke all on function public\.tombstone_chat_message\(uuid\)/i);
  });

  it('lets either side remove any line in a direct or agent thread', () => {
    // Only a group keeps the sender test; direct and agent fall through it.
    expect(sql).toMatch(/if v_kind = 'group' and v_sender is distinct from v_uid then/i);
    expect(sql).not.toMatch(/v_kind not in \('direct', 'agent'\)/i);
  });

  it('keeps a line with an open proposal out of reach', () => {
    expect(sql).toMatch(/a\.status = 'proposed'/i);
  });

  it('tombstones instead of hard-deleting, and keeps a tombstone final', () => {
    expect(sql).toMatch(/set deleted_at = now\(\)/i);
    expect(sql).toMatch(/body = null/i);
    expect(sql).toMatch(/deleted_at is null/i);
  });

  it('releases the message’s attachment rows, whoever uploaded them', () => {
    expect(sql).toMatch(/delete from public\.chat_attachments\s+where message_id = p_message_id/i);
    expect(sql).not.toMatch(/delete from public\.chat_attachments[\s\S]*?uploader_id/i);
  });

  it('stops a tombstoned message’s attachments from being read', () => {
    expect(sql).toMatch(/m\.deleted_at is null/i);
  });
});
