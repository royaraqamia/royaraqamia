'use client';

import { useEffect, type RefObject } from 'react';

/** The clear space the floating player keeps above the composer. */
const GAP = 12;

/**
 * How far the composer's top is from the viewport's bottom, published as
 * `--roy-chat-composer-lift` on `<html>` while the chat surface is mounted.
 *
 * A thread's composer is in the page's flow, so a fixed floating player would
 * otherwise sit on top of it. The number is measured rather than written into
 * CSS: the composer grows with a staged file, a recording bar and the software
 * keyboard, and the page's own height already subtracts the keyboard cover.
 */
export function useComposerLift(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const publish = () => {
      const rect = element.getBoundingClientRect();
      const lift = Math.round(Math.max(window.innerHeight - rect.top, 0) + GAP);
      document.documentElement.style.setProperty('--roy-chat-composer-lift', `${lift}px`);
    };

    publish();

    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    resize?.observe(element);
    window.addEventListener('resize', publish);
    window.visualViewport?.addEventListener('resize', publish);

    return () => {
      resize?.disconnect();
      window.removeEventListener('resize', publish);
      window.visualViewport?.removeEventListener('resize', publish);
      document.documentElement.style.removeProperty('--roy-chat-composer-lift');
    };
  }, [ref]);
}
