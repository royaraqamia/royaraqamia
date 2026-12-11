'use client';

import Link from 'next/link';

import { cn } from '@/frontend/shared/cn';
import { QURAN_PAGE_COPY } from './quran-page-copy';
import { rememberQuranView, type QuranView } from './view-preference';

interface QuranViewTabsProps {
  active: QuranView;
  /** The sura view's address for this sura. */
  ayahHref: string;
  /** The printed page that holds the sura's first Ayah. */
  mushafHref: string;
}

/**
 * The reader's two views, as two links (ADR-0266).
 *
 * They are links rather than a tablist because they are two documents: the sura
 * and the printed page are different URLs with different content, and a tab
 * without a tabpanel would announce nothing (#2176). `aria-current="page"` is
 * what tells a screen reader which one is open.
 *
 * Choosing one is also the only place the preference is written: the URL is what
 * a link opens, and the stored choice is what the reader's next sura opens.
 */
export function QuranViewTabs({ active, ayahHref, mushafHref }: QuranViewTabsProps) {
  return (
    <nav
      aria-label={QURAN_PAGE_COPY.viewLabel}
      data-visual="quran-view-tabs"
      className="quran-view-tabs"
    >
      <Link
        href={ayahHref}
        onClick={() => rememberQuranView('ayah')}
        aria-current={active === 'ayah' ? 'page' : undefined}
        className={cn('quran-view-tab', active === 'ayah' && 'quran-view-tab-active')}
      >
        {QURAN_PAGE_COPY.viewAyahs}
      </Link>
      <Link
        href={mushafHref}
        onClick={() => rememberQuranView('mushaf')}
        aria-current={active === 'mushaf' ? 'page' : undefined}
        className={cn('quran-view-tab', active === 'mushaf' && 'quran-view-tab-active')}
      >
        {QURAN_PAGE_COPY.viewMushaf}
      </Link>
    </nav>
  );
}
