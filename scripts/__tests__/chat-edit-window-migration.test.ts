import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';
import { CHAT_EDIT_WINDOW_MS } from '../../shared/contracts/chat';

const MIGRATION = resolve(process.cwd(), 'supabase/migrations/20270202000000_chat_edit_window.sql');
const ANDROID = resolve(
  process.cwd(),
  'android/app/src/main/kotlin/com/royaraqamia/app/chats/ChatThread.kt'
);
const sql = readFileSync(MIGRATION, 'utf8');
const kotlin = readFileSync(ANDROID, 'utf8');

describe('chat edit window', () => {
  it('is twenty-four hours in the contract', () => {
    expect(CHAT_EDIT_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('is the same window in the SQL guard and the Android client', () => {
    const hours = CHAT_EDIT_WINDOW_MS / (60 * 60 * 1000);
    expect(Number.isInteger(hours)).toBe(true);

    expect(sql).toContain(`interval '${hours} hours'`);
    expect(sql).not.toContain("interval '15 minutes'");
    expect(kotlin).toContain(`Duration.ofHours(${hours})`);
    expect(kotlin).not.toContain('Duration.ofMinutes(15)');
  });

  it('keeps the tombstone final and clears a body carried with it', () => {
    expect(sql).toMatch(/if old\.deleted_at is not null/i);
    expect(sql).toMatch(/new\.body := null/i);
    expect(sql).toMatch(/new\.edited_at := old\.edited_at/i);
  });
});
