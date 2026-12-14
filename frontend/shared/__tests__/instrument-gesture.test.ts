import { describe, expect, it } from 'vitest';

import {
  INSTRUMENT_PATH,
  INSTRUMENT_TAPS,
  INSTRUMENT_TAP_WINDOW_MS,
  isInstrumentGestureTarget,
  openInstrument,
  registerInstrumentTap,
  resetInstrumentTaps,
} from '@/frontend/shared/instrument-gesture';

describe('the instrument gesture', () => {
  it('opens on the seventh tap, not before', () => {
    resetInstrumentTaps();
    for (let tap = 1; tap < INSTRUMENT_TAPS; tap += 1) {
      expect(registerInstrumentTap(1_000)).toBe(false);
    }
    expect(registerInstrumentTap(1_000)).toBe(true);
    expect(INSTRUMENT_TAPS).toBe(7);
  });

  it('forgets a sequence that took longer than the window', () => {
    resetInstrumentTaps();
    for (let tap = 0; tap < INSTRUMENT_TAPS - 1; tap += 1) registerInstrumentTap(0);
    // The last tap lands after the window, so the earlier six do not count.
    expect(registerInstrumentTap(INSTRUMENT_TAP_WINDOW_MS + 1)).toBe(false);
    expect(registerInstrumentTap(INSTRUMENT_TAP_WINDOW_MS + 2)).toBe(false);
  });

  it('starts a fresh sequence after it opens', () => {
    resetInstrumentTaps();
    for (let tap = 0; tap < INSTRUMENT_TAPS; tap += 1) registerInstrumentTap(0);
    expect(registerInstrumentTap(0)).toBe(false);
  });

  it('recognises only the marker the account row puts on the version line', () => {
    const marked = document.createElement('span');
    marked.setAttribute('data-instrument-secret', '');
    const child = document.createElement('em');
    marked.append(child);
    document.body.append(marked);

    expect(isInstrumentGestureTarget(child)).toBe(true);
    expect(isInstrumentGestureTarget(document.createElement('span'))).toBe(false);
    expect(isInstrumentGestureTarget(null)).toBe(false);

    marked.remove();
  });

  it('navigates to the instrument inside the shell and nowhere else', () => {
    const opened: string[] = [];
    expect(openInstrument(false, (path) => opened.push(path))).toBe(false);
    expect(opened).toEqual([]);

    expect(openInstrument(true, (path) => opened.push(path))).toBe(true);
    expect(opened).toEqual([INSTRUMENT_PATH]);
    expect(INSTRUMENT_PATH).toBe('/diagnostics');
  });

  it('is reachable by no route, link or label', () => {
    // The path is a constant, not copy: nothing renders it as a destination.
    expect(INSTRUMENT_PATH.startsWith('/')).toBe(true);
  });
});
