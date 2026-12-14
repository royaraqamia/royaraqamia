/**
 * The app-screen gesture that opens the diagnostics instrument (#2503, #2530).
 *
 * The release APK carries the instrument — the owner has no computer and
 * installs no debug build, so the phone's copy of the published app is the only
 * place phases 6 to 10 can read it — but the app never shows it. The door is the
 * app, no member-facing screen links to the instrument, and the only way in is
 * this gesture: seven taps on the version line of the update row, inside the
 * shell, within four seconds.
 *
 * It is deliberately not discoverable: no label, no focusable target of its own,
 * and a no-op outside the native app, so a browser visitor tapping the same text
 * gets nothing.
 */

import { isNativeApp } from '@/frontend/shared/native-shell';

/** Where the instrument document answers. Phase 2 moves the panel here. */
export const INSTRUMENT_PATH = '/diagnostics';

/** Taps that open the instrument. */
export const INSTRUMENT_TAPS = 7;

/** How long the taps may take. A slower sequence is a person reading, not asking. */
export const INSTRUMENT_TAP_WINDOW_MS = 4_000;

let taps = 0;
let firstTapAt = 0;

/**
 * Counts one tap and answers whether the sequence is complete. The count resets
 * on the completing tap and whenever a tap lands outside the window, so a
 * gesture cannot be "finished" across two unrelated moments.
 */
export function registerInstrumentTap(now = Date.now()): boolean {
  if (taps === 0 || now - firstTapAt > INSTRUMENT_TAP_WINDOW_MS) {
    taps = 0;
    firstTapAt = now;
  }

  taps += 1;
  if (taps < INSTRUMENT_TAPS) return false;

  taps = 0;
  firstTapAt = 0;
  return true;
}

/** Drops a partial sequence. The sign-out purge and tests use it. */
export function resetInstrumentTaps(): void {
  taps = 0;
  firstTapAt = 0;
}

/** Whether an event came from the marker the account row puts on its version line. */
export function isInstrumentGestureTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-instrument-secret]') !== null;
}

/**
 * Opens the instrument document, inside the shell only. Returns whether it
 * navigated, so a caller can stop the row's own action when it did.
 */
export function openInstrument(
  isApp: boolean = isNativeApp(),
  navigate: (path: string) => void = (path) => location.assign(path)
): boolean {
  if (!isApp) return false;
  navigate(INSTRUMENT_PATH);
  return true;
}
