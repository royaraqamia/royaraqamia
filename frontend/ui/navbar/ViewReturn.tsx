'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

import {
  consumeTabReturn,
  markTabReturn,
  readView,
  RESTORE_MIN_Y,
  writeView,
} from '@/frontend/shared/view-return-local';
import { isTabRoute } from './route-kind';

/**
 * A page a tab left is where the tab comes back to (#2401, ADR-0270).
 *
 * The four destinations are documents, and leaving one unmounts it: the scroll
 * offset goes with it, and coming back used to start at the top. This keeps the
 * one thing the member can see they lost — where they were — as a device record,
 * written while the page is scrolled and read on the return.
 *
 * Only a return restores. A cold load, a reload, a shared link and a push are
 * arrivals the member did not make from inside the app, and each must start at
 * the top. What counts as a return is the bar's press on a slot (`BottomTabBar`)
 * and a traversal inside the document — the tab that names the entry behind is
 * collapsed into `router.back()` by `NavHistoryTracker`, so most tab returns
 * arrive as a pop the bar never sees.
 *
 * The restore is also the fix for the late paint: whether our loop or the
 * browser's own restoration scrolls first, the offset is only reachable once the
 * content is tall enough, so the loop re-asserts it until it is.
 *
 * Mounted once by the root layout, beside `NavHistoryTracker`.
 */

/** Longer than a second of retries is a page that is not going to grow. */
const RESTORE_DEADLINE_MS = 1200;

/**
 * A scroll writes the record at most this often: frequent enough that the record
 * is the place the member left, rare enough that a flick is not one storage
 * write per frame.
 */
const RECORD_INTERVAL_MS = 250;

/**
 * Puts the page back at `y`, waiting for the content that makes the offset
 * reachable.
 *
 * The offset is often deeper than the first paint is tall: a chat list paints
 * from the device cache a frame or two after the shell, and a list that is still
 * short clamps every scroll to its own height.
 *
 * It stops on the member's first gesture or as soon as the document is no longer
 * the one it was restoring — a restore that fights someone's own scroll, or
 * keeps pulling a page they have already left, is worse than landing at the top.
 */
function restoreScroll(y: number, pathname: string): void {
  const target = Math.max(0, y);
  if (target < RESTORE_MIN_Y) return;

  let frame = 0;
  let done = false;
  const started = performance.now();

  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('pointerdown', stop);
    window.removeEventListener('keydown', stop);
  };

  const step = () => {
    if (done) return;
    if (window.location.pathname !== pathname) {
      stop();
      return;
    }

    window.scrollTo(0, target);

    if (
      Math.abs(window.scrollY - target) <= 2 ||
      performance.now() - started > RESTORE_DEADLINE_MS
    ) {
      stop();
      return;
    }

    frame = requestAnimationFrame(step);
  };

  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('pointerdown', stop, { passive: true });
  window.addEventListener('keydown', stop);

  frame = requestAnimationFrame(step);
}

export function ViewReturn() {
  const pathname = usePathname();

  // A traversal is a return nobody else reports. It is the shape most tab
  // returns take: the press that names the entry behind is turned into
  // `router.back()` before the link's own handler runs (`NavHistoryTracker`),
  // and the browser's back button never passes through the bar at all.
  useEffect(() => {
    const onPop = () => markTabReturn(window.location.pathname);

    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!isTabRoute(pathname) || !consumeTabReturn(pathname)) return;

    const y = readView(pathname);
    // No cleanup on purpose: the loop stops itself on the member's gesture, on
    // the page it does not belong to any more, or at its own deadline, so a
    // double-invoked effect (Strict Mode, development) starts it rather than
    // cancelling the only one that ran.
    if (y !== null) restoreScroll(y, pathname);
  }, [pathname]);

  // The offset is written while it is still the page's own. By the commit that
  // follows a navigation the browser has already put the next page at its top,
  // so a reader of the old offset at that moment reads the new page's zero.
  useEffect(() => {
    if (!isTabRoute(pathname)) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => writeView(pathname, window.scrollY);

    const onScroll = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        write();
      }, RECORD_INTERVAL_MS);
    };
    // A document can be closed without ever changing pathname — the installed
    // shell is backgrounded, the tab is swiped away.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') write();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pathname]);

  return null;
}
