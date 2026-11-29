import { describe, expect, it } from 'vitest';

import {
  ASSISTANT_THREAD_TITLE_MAX,
  assistantThreadTitle,
} from '@/backend/services/chat/assistant-thread-title';

describe('assistantThreadTitle', () => {
  it('leaves the first thread named after the catalogue entry alone', () => {
    expect(assistantThreadTitle('طبيب أسنان', 1)).toBe('طبيب أسنان');
  });

  it('numbers later threads with an em dash and ASCII digits', () => {
    expect(assistantThreadTitle('طبيب أسنان', 2)).toBe('طبيب أسنان — 2');
  });

  it('rewrites Arabic-Indic digits in the catalogue name to ASCII', () => {
    const pasted = `طبيب ${String.fromCharCode(0x0661, 0x0662)}`;
    expect(assistantThreadTitle(pasted, 2)).toBe('طبيب 12 — 2');
  });

  it('trims a long name so the title still fits the table check', () => {
    const title = assistantThreadTitle('م'.repeat(120), 2);
    expect(Array.from(title).length).toBe(ASSISTANT_THREAD_TITLE_MAX);
    expect(title).toMatch(/ — 2$/);
  });
});
