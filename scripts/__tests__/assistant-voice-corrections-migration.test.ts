import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * There is no local Supabase stack here, so the migration is the production
 * path and these assertions read it. What is pinned is the voice-note contract:
 * the worker writes the transcript into the existing member row without stamping
 * it as a member edit, only for a live user message carrying audio, and only
 * the service role may call it. A failed or cancelled turn returns the reserved
 * allowance through the turn row's event id on every terminal path.
 */
const TRANSCRIPT_SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270327000000_chat_message_transcript.sql'),
  'utf8'
);
const REFUND_SQL = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20270327000001_agent_turn_allowance_refund.sql'),
  'utf8'
);
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = (sql: string) => withoutComments(sql).replace(/\s+/g, ' ').toLowerCase();

describe('the voice note transcript migration (ADR-0126)', () => {
  const text = flat(TRANSCRIPT_SQL);

  it('lets the guard preserve edited_at only for the trusted transcript write', () => {
    expect(text).toContain("current_setting('app.chat_transcript_write', true) = 'on'");
    expect(text).toContain('new.edited_at := old.edited_at');
    expect(text).toContain('new.edited_at := now()');
  });

  it('writes only a live user message that carries an audio attachment', () => {
    expect(text).toContain('create or replace function public.set_chat_message_transcript(');
    expect(text).toContain('security definer');
    expect(text).toContain("m.sender_kind = 'user'");
    expect(text).toContain('m.deleted_at is null');
    expect(text).toContain("lower(a.mime_type) like 'audio/%'");
    expect(text).toContain("perform set_config('app.chat_transcript_write', 'on', true)");
  });

  it('is callable by service_role only', () => {
    expect(text).toContain(
      'revoke all on function public.set_chat_message_transcript(uuid, uuid, text) from public, anon, authenticated'
    );
    expect(text).toContain(
      'grant execute on function public.set_chat_message_transcript(uuid, uuid, text) to service_role'
    );
  });
});

describe('the turn allowance refund migration (ADR-0233)', () => {
  const text = flat(REFUND_SQL);

  it('stores the reserved usage event on the turn row', () => {
    expect(text).toContain('add column if not exists usage_event_id uuid');
  });

  it('releases the exact reserved event on terminal failure or cancellation', () => {
    expect(text).toContain("new.state in ('failed', 'cancelled')");
    expect(text).toContain("old.state in ('queued', 'running')");
    expect(text).toContain('perform public.release_usage(new.usage_event_id, new.member_id)');
    expect(text).toContain('new.usage_event_id := null');
    expect(text).toContain('before update of state on public.agent_turns');
  });

  it('keeps the trigger function off the member-facing roles', () => {
    expect(text).toContain(
      'revoke all on function private.release_failed_turn_allowance() from public, anon, authenticated'
    );
  });
});
