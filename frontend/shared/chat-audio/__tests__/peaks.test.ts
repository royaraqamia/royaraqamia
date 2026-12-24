import { describe, expect, it } from 'vitest';

import { ChatAttachmentInputSchema } from '@/shared/contracts/chat';

import { fromWirePeaks, peaksOf, toWirePeaks } from '../peaks';

/**
 * The boundary the voice note crosses on its way to the row: the decoder and the
 * scrubber draw 0-1, the contract and the `smallint[]` column store 0-100. A
 * fraction in the wire shape is a send the server refuses with a 400.
 */
describe('voice-note peaks', () => {
  it('round-trips the recorder’s normalised bars through the stored shape', () => {
    const normal = peaksOf(new Float32Array([0.5, 0.5, 0.25, 0.25]), 2);
    const wire = toWirePeaks(normal);

    expect(wire).toEqual([100, 83]);
    expect(wire.every(Number.isInteger)).toBe(true);
    expect(fromWirePeaks(wire)[0]).toBeCloseTo(1);
    expect(fromWirePeaks(wire)[1]).toBeCloseTo(0.83, 2);
  });

  it('follows RMS energy instead of one loud sample in a bar', () => {
    const samples = new Float32Array(200);
    // First bar: steady speech. Second bar: one click in otherwise silence.
    samples.fill(0.5, 0, 100);
    samples[150] = 1;
    const peaks = peaksOf(samples, 2);

    expect(peaks[0]).toBeGreaterThan(peaks[1]!);
  });

  it('keeps quieter speech visible beside one loud burst', () => {
    const samples = new Float32Array(1_000);
    // Ten 100-sample bars: speech at 5% everywhere, one full-scale burst in
    // the middle. Scaling by the burst alone turned the rest into dots.
    for (let bar = 0; bar < 10; bar += 1) {
      const amplitude = bar === 5 ? 1 : 0.05;
      samples.fill(amplitude, bar * 100, (bar + 1) * 100);
    }
    const peaks = peaksOf(samples, 10);

    expect(peaks[5]).toBeCloseTo(1, 1);
    expect(peaks[0]).toBeGreaterThan(0.35);
    expect(peaks[9]).toBeGreaterThan(0.35);
  });

  it('keeps true silence at zero', () => {
    expect(peaksOf(new Float32Array(400), 4)).toEqual([0, 0, 0, 0]);
  });

  it('produces a shape the attachment schema accepts', () => {
    const wire = toWirePeaks(peaksOf(new Float32Array([0.2, 0.2, 0.1, 0.1]), 2));

    expect(
      ChatAttachmentInputSchema.safeParse({
        storagePath: 'c-1/00000000-0000-0000-0000-000000000000/file.wav',
        fileName: 'voice-note.wav',
        mimeType: 'audio/wav',
        byteSize: 1_000,
        peaks: wire,
      }).success
    ).toBe(true);
  });

  it('keeps a silent clip at zero rather than refusing it', () => {
    const wire = toWirePeaks(peaksOf(new Float32Array([0, 0, 0, 0]), 2));

    expect(wire).toEqual([0, 0]);
    expect(fromWirePeaks(wire)).toEqual([0, 0]);
  });

  it('reads an older row that stored no shape as no shape', () => {
    expect(fromWirePeaks(null)).toEqual([]);
    expect(fromWirePeaks(undefined)).toEqual([]);
  });
});
