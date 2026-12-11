import { describe, expect, it } from 'vitest';

import { formatRecordingDuration, formatVoiceDuration } from '@/frontend/ui/chats/voice-copy';

describe('formatVoiceDuration', () => {
  it('draws a settled clip without tenths', () => {
    expect(formatVoiceDuration(0)).toBe('0:00');
    expect(formatVoiceDuration(13_000)).toBe('0:13');
    expect(formatVoiceDuration(60_000)).toBe('1:00');
  });
});

describe('formatRecordingDuration', () => {
  it('draws the running clock with tenths', () => {
    expect(formatRecordingDuration(0)).toBe('0:00,0');
    expect(formatRecordingDuration(4_700)).toBe('0:04,7');
    expect(formatRecordingDuration(59_960)).toBe('0:59,9');
    expect(formatRecordingDuration(60_000)).toBe('1:00,0');
  });

  it('floors instead of rounding a clip into a second it has not reached', () => {
    expect(formatRecordingDuration(1_999)).toBe('0:01,9');
    expect(formatRecordingDuration(999)).toBe('0:00,9');
  });

  it('never draws a negative clock', () => {
    expect(formatRecordingDuration(-250)).toBe('0:00,0');
  });
});
