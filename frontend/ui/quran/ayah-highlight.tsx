'use client';

import { useEffect } from 'react';

/**
 * Marks the Ayah the URL points at (P4).
 *
 * A search hit, a Bookmark or «أكمل القراءة» opens an Ayah anchor —
 * `/quran/N#ayah-M` on a sura or `/quran/page/P#ayah-S-M` on a printed page —
 * and the browser scrolls there on its own, but a scroll alone leaves the
 * reader guessing which of 286 Ayat is the one they picked. Marking it is what
 * makes the anchor mean something, and it survives the scroll that follows
 * because nothing removes it: unlike the playing Ayah's mark, this is not a
 * moving target but a decision the reader made.
 *
 * The hash is looked up by the exact element id rather than by the bare Ayah
 * number: a printed page holds two suras at once, so `#ayah-2-255` and
 * `#ayah-2-1` are different targets even when the numbers alone are not.
 *
 * It runs on the client because the hash is not part of the request: the page
 * is static and prerendered, and every reader gets the same HTML.
 */
export function AyahAnchorHighlight() {
  useEffect(() => {
    const apply = () => {
      for (const element of document.querySelectorAll<HTMLElement>('[data-ayah-target]')) {
        element.removeAttribute('data-ayah-target');
      }

      const id = window.location.hash.slice(1);
      if (!/^ayah-\d+(?:-\d+)?$/.test(id)) return;

      const target = document.getElementById(id);
      if (!target) return;
      // A sura's anchor is the Ayah element itself; a printed page's anchor is
      // the inline span wrapping the Ayah's text and its number/mark.
      const ayah = target.hasAttribute('data-ayah') ? target : target.querySelector('[data-ayah]');
      if (!ayah) return;

      target.setAttribute('data-ayah-target', 'true');
      // The site's global smooth scrolling would animate a long sura jump and
      // make the reading-line observer write an intermediate Ayah on the way;
      // landing on the named Ayah is a jump, not a traversal.
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    };

    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  return null;
}
