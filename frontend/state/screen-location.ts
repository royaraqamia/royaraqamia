/**
 * Where the member is right now, for the assistant's screen snapshot (#1419,
 * ADR-0181).
 *
 * The shell records this on every route and title change, so it is already
 * current before the assistant's lazily loaded panel exists. Composition and
 * redaction stay in `screen-context.ts` (the panel's chunk): this module only
 * remembers the path, the query and the title, never the page's fields or text.
 */

export interface ScreenLocation {
  /** The pathname the member is on, e.g. `/spendtrack`. */
  pathname: string;
  /** The query string without a leading `?`, e.g. `tab=/quran`. */
  search: string;
  /** The browser document title, still carrying the site suffix. */
  title: string;
}

let current: ScreenLocation | null = null;

/** Record the shell's current location, or `null` for no location yet. */
export function recordScreenLocation(next: ScreenLocation | null): void {
  if (
    current === next ||
    (current !== null &&
      next !== null &&
      current.pathname === next.pathname &&
      current.search === next.search &&
      current.title === next.title)
  ) {
    return;
  }
  current = next;
}

/** The latest location the shell recorded, or `null` before it has run. */
export function screenLocation(): ScreenLocation | null {
  return current;
}
