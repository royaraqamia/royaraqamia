import { afterEach, describe, expect, it } from 'vitest';

import {
  clearMediaProgress,
  markMediaPlayed,
  readMediaProgress,
  resetMediaProgress,
  resumePositionMs,
  saveMediaPosition,
  subscribeMediaProgress,
  writeMediaProgress,
} from '../media-progress';

afterEach(() => {
  resetMediaProgress();
});

describe('media progress memory', () => {
  it('remembers a position and offers it as the resume point', () => {
    saveMediaPosition('video-1', 45_000, 120_000);
    const saved = readMediaProgress('video-1');
    expect(saved).toMatchObject({ positionMs: 45_000, durationMs: 120_000, completed: false });
    expect(resumePositionMs(saved, 120_000)).toBe(45_000);
  });

  it('ignores positions too close to the start or the end', () => {
    expect(
      resumePositionMs(
        writeMediaProgress('a', { positionMs: 1_000, durationMs: 60_000, completed: false }),
        60_000
      )
    ).toBe(0);
    expect(
      resumePositionMs(
        writeMediaProgress('b', { positionMs: 58_000, durationMs: 60_000, completed: false }),
        60_000
      )
    ).toBe(0);
  });

  it('marks a clip completed near the end and starts it fresh next time', () => {
    const saved = saveMediaPosition('video-2', 115_000, 120_000);
    expect(saved.completed).toBe(true);
    expect(saved.positionMs).toBe(0);
    expect(resumePositionMs(saved, 120_000)).toBe(0);
  });

  it('clears a single record without touching the rest', () => {
    writeMediaProgress('one', { positionMs: 4_000, durationMs: 60_000, completed: false });
    writeMediaProgress('two', { positionMs: 5_000, durationMs: 60_000, completed: false });
    clearMediaProgress('one');
    expect(readMediaProgress('one')).toBeNull();
    expect(readMediaProgress('two')?.positionMs).toBe(5_000);
  });

  it('marks a clip played or unplayed and notifies listeners', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeMediaProgress(() => {
      seen.push(readMediaProgress('clip-9')?.completed === true);
    });
    writeMediaProgress('clip-9', { positionMs: 8_000, durationMs: 60_000, completed: false });
    markMediaPlayed('clip-9', true);
    expect(readMediaProgress('clip-9')).toMatchObject({ completed: true, positionMs: 0 });
    markMediaPlayed('clip-9', false);
    expect(readMediaProgress('clip-9')).toMatchObject({ completed: false, positionMs: 0 });
    unsubscribe();
    expect(seen).toContain(true);
    expect(seen).toContain(false);
  });

  it('survives malformed stored JSON', () => {
    window.localStorage.setItem('roy.media-progress.v1', '{bad');
    expect(readMediaProgress('anything')).toBeNull();
  });

  it('caps the number of stored records', () => {
    for (let index = 0; index < 170; index += 1) {
      writeMediaProgress(`clip-${index}`, {
        positionMs: 4_000,
        durationMs: 60_000,
        completed: false,
        updatedAt: index + 1,
      });
    }
    expect(readMediaProgress('clip-0')).toBeNull();
    expect(readMediaProgress('clip-169')).not.toBeNull();
  });
});
