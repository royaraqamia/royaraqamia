import { describe, expect, it } from 'vitest';

import { WAVE_BARS, waveformBars } from '@/frontend/ui/chats/voice-waveform';

describe('waveformBars', () => {
  it('draws nothing before the first reading', () => {
    expect(waveformBars([])).toEqual([]);
  });

  it('keeps the loudest reading in each share of the clip', () => {
    expect(waveformBars([0.1, 0.5, 0.2, 1], 2)).toEqual([0.5, 1]);
  });

  it('scales to the clip, so a quiet note still has a shape', () => {
    expect(waveformBars([0.02, 0.04, 0.01, 0.02], 2)).toEqual([1, 0.5]);
  });

  it('answers the bar count the row has room for', () => {
    expect(waveformBars([0.3], WAVE_BARS)).toHaveLength(WAVE_BARS);
    expect(
      waveformBars(
        Array.from({ length: 600 }, () => 0.2),
        4
      )
    ).toEqual([1, 1, 1, 1]);
  });

  it('stays flat when the microphone heard silence', () => {
    expect(waveformBars([0, 0, 0, 0], 2)).toEqual([0, 0]);
  });
});
