import { describe, expect, it } from 'vitest';

import {
  isGenericVoiceNoteName,
  isPlaceholderVoiceNoteName,
  voiceNoteFileName,
  voiceNoteSaveFileName,
} from '../voice-file-name';

describe('voice note file names', () => {
  it('builds an ASCII, sortable, timestamped WAV name', () => {
    const name = voiceNoteFileName(new Date(2026, 11, 21, 15, 32, 7));
    expect(name).toBe('voice-note-2026-12-21-153207.wav');
    expect(/^[a-z0-9.-]+$/.test(name)).toBe(true);
  });

  it('recognises the old placeholder and timestamped names as voice notes', () => {
    expect(isPlaceholderVoiceNoteName('voice-note.wav')).toBe(true);
    expect(isPlaceholderVoiceNoteName('voice-note-2026-12-21-153207.wav')).toBe(false);
    expect(isGenericVoiceNoteName('voice-note.wav')).toBe(true);
    expect(isGenericVoiceNoteName('voice-note-2026-12-21-153207.wav')).toBe(true);
    expect(isGenericVoiceNoteName('voice.ogg')).toBe(true);
    expect(isGenericVoiceNoteName('voice.opus')).toBe(true);
    expect(isGenericVoiceNoteName('interview.wav')).toBe(false);
    expect(isGenericVoiceNoteName('song.mp3')).toBe(false);
    expect(isGenericVoiceNoteName('voice-memo.ogg')).toBe(false);
  });

  it('gives an old shared placeholder a timestamped name when saving', () => {
    const saved = voiceNoteSaveFileName('voice-note.wav', new Date(2026, 11, 23, 9, 5, 4));
    expect(saved).toBe('voice-note-2026-12-23-090504.wav');
    expect(voiceNoteSaveFileName('interview.wav')).toBe('interview.wav');
    expect(voiceNoteSaveFileName('voice-note-2026-12-21-153207.wav')).toBe(
      'voice-note-2026-12-21-153207.wav'
    );
  });
});
