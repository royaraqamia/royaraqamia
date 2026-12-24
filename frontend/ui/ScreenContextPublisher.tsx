'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

import { recordScreenLocation } from '@/frontend/state/screen-location';

/**
 * The shell's route provider for the assistant's eyes (ADR-0181, decision 2).
 *
 * It is mounted once by the site's shell and the bundled app's provider stack,
 * before the assistant panel's lazily imported chunk exists. It records only
 * what the path and the document title know; the panel composes and redacts the
 * snapshot at send time from this location and the open screen scopes.
 *
 * The title is read again when the document updates it: a client route renders
 * the view first and sets its title in an effect, and in the bundled shell the
 * route chunk may arrive after the URL changed.
 */
export function ScreenContextPublisher() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const record = () => {
      recordScreenLocation({
        pathname: pathname ?? '/',
        search,
        title: document.title,
      });
    };
    record();

    const head = document.head;
    if (typeof MutationObserver === 'undefined' || !head) return;
    const observer = new MutationObserver(record);
    observer.observe(head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pathname, search]);

  return null;
}
