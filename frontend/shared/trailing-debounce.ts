/**
 * One read per burst (ADR-0060): a run of Realtime hints collapses into a
 * single read at the end of the window, so ten inserts in one thread cost one
 * pull instead of ten.
 *
 * `leading` is the one exception the chats surfaces ask for: when the caller
 * says the member is already looking at the newest line (`/chats/[id]` pinned to
 * the bottom of the thread), the first hint of a quiet window is read at once
 * instead of waiting out the window — the line is on screen before the reader
 * notices it is late. A hint that lands while that window is still open folds
 * into the one trailing read, so a burst is still two reads at most.
 */
export interface TrailingTask {
  /** Ask for a run; a call inside the window folds into the one that follows. */
  schedule: () => void;
  /** Drop a pending run, for a screen that is closing. */
  cancel: () => void;
}

/**
 * How long a chats burst waits before it is one read (#2262). Inside the
 * 150–250 ms window the issue asks for: long enough that a peer's run of lines
 * arrives as one pull, short enough that a lone line lands before the reader
 * looks away.
 */
export const CHAT_REALTIME_DEBOUNCE_MS = 200;

export function trailingDebounce(
  run: () => void,
  waitMs: number,
  options: { leading?: () => boolean } = {}
): TrailingTask {
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Whether a hint has landed since the last run. */
  let dirty = false;

  return {
    schedule: () => {
      if (timer !== null) {
        clearTimeout(timer);
        dirty = true;
      } else if (options.leading?.()) {
        // The first hint of a quiet window, read now: the window still opens,
        // so anything that follows it is coalesced into one trailing read.
        run();
      } else {
        dirty = true;
      }

      timer = setTimeout(() => {
        timer = null;
        if (!dirty) return;
        dirty = false;
        run();
      }, waitMs);
    },
    cancel: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      dirty = false;
    },
  };
}
