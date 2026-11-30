import { describe, expect, it, vi } from 'vitest';

const byKey = vi.fn((key: string) => (key === 'dentist' ? { key } : null));
vi.mock('@/backend/services/chat/specialist-catalogue', () => ({
  specialistByKey: (key: string) => byKey(key),
}));

import {
  isKnownAssistantKey,
  UNKNOWN_ASSISTANT_KEY,
} from '@/backend/services/chat/assistant-identity-key';

/** The identity route refuses a key before it touches a row (ADR-0234). */
describe('the assistant key gate', () => {
  it('accepts the general assistant and a catalogue specialist', () => {
    expect(isKnownAssistantKey('default')).toBe(true);
    expect(isKnownAssistantKey('dentist')).toBe(true);
  });

  it('refuses an unknown, empty or near-miss key', () => {
    for (const key of ['', 'unknown', 'Dentist', 'default/../../me']) {
      expect(isKnownAssistantKey(key)).toBe(false);
    }
    expect(UNKNOWN_ASSISTANT_KEY).toBeTruthy();
  });
});
