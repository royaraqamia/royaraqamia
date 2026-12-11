'use client';

import Link from 'next/link';
import { BookMarked, BookOpenCheck, X } from 'lucide-react';
import { useQuranReader } from '@/frontend/state/quran/use-quran-reader';
import { pageOfStarts } from '@/shared/contracts/quran-pages';
import { QURAN_INDEX_COPY } from './quran-index-copy';
import { useQuranPages } from './quran-pages-context';
import { QURAN_READING_PANEL_COPY } from './reading-panel-copy';
import { QuranSyncStatus } from './sync-status';
import { useQuranView } from './view-preference';

interface ReadingPanelProps {
  /**
   * The suras' names, indexed by `surah - 1`.
   *
   * The panel only ever names a handful of suras, so it is handed the names
   * rather than the whole index — the page has already rendered that, and a
   * second copy of it would be a second copy of the record.
   */
  names: readonly string[];
  /** «أكمل القراءة», from `shared/copy/quran-index.json`. */
  resumeLabel?: string;
  /** «الآية», the word before the number. */
  ayahLabel?: string;
}

/**
 * What a reader brings back to the index: where they stopped, and what they
 * marked. Both live in the Local Store (ADR-0056), and the index itself is static
 * HTML that never waits on it — so this paints the last screen it recorded
 * (#495) and replaces it when the store answers, rather than rendering nothing
 * for the first frame.
 */
export function ReadingPanel({
  names,
  resumeLabel = QURAN_INDEX_COPY.resumeReading,
  ayahLabel = QURAN_INDEX_COPY.resumeAyah,
}: ReadingPanelProps) {
  const reader = useQuranReader();
  const { ready, readingPosition, bookmarks, removeBookmark } = reader;
  const pages = useQuranPages();
  const view = useQuranView();
  if (!readingPosition && bookmarks.length === 0) return null;

  const nameOf = (surah: number) => names[surah - 1] ?? '';

  /**
   * The Ayah's address in the view the reader chose. The sura is the default
   * (the URL a link opens wins over the preference); a reader who chose the
   * printed page is returned to that page, at the Ayah's own id there.
   */
  const hrefFor = (surah: number, ayah: number) => {
    const page = view === 'mushaf' && pages ? pageOfStarts(pages, surah, ayah) : null;
    return page ? `/quran/page/${page}#ayah-${surah}-${ayah}` : `/quran/${surah}#ayah-${ayah}`;
  };

  return (
    <div className="flex flex-col gap-3">
      <QuranSyncStatus reader={reader} />
      {readingPosition ? (
        <Link
          href={hrefFor(readingPosition.surah, readingPosition.ayah)}
          className="group flex items-center gap-4 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3.5 transition-safe hover:border-primary/50 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <BookOpenCheck aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <span className="flex min-w-0 flex-col">
            <span className="text-[11px] text-muted-foreground">{resumeLabel}</span>
            <span className="truncate font-bold text-foreground">
              {nameOf(readingPosition.surah)} · {ayahLabel}{' '}
              <span className="font-heading">{readingPosition.ayah}</span>
            </span>
          </span>
        </Link>
      ) : null}

      {bookmarks.length > 0 ? (
        <section
          aria-label={QURAN_READING_PANEL_COPY.bookmarks}
          className="rounded-2xl border border-border/60 bg-card/60 px-4 py-3.5"
        >
          <p className="flex items-center gap-2 text-sm font-bold text-foreground">
            <BookMarked aria-hidden="true" className="size-4 text-primary" />
            {QURAN_READING_PANEL_COPY.bookmarks}
            <span className="font-normal text-muted-foreground">
              (<span className="font-heading">{bookmarks.length}</span>)
            </span>
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {bookmarks.map((bookmark) => (
              <li
                key={bookmark.clientId}
                className="flex items-center gap-0.5 rounded-lg border border-border/60 bg-background/60 pe-1"
              >
                <Link
                  href={hrefFor(bookmark.surah, bookmark.ayah)}
                  className="px-2.5 py-1.5 text-xs font-bold text-foreground transition-safe hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {nameOf(bookmark.surah)} · <span className="font-heading">{bookmark.ayah}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => void removeBookmark(bookmark.clientId)}
                  disabled={!ready}
                  aria-label={QURAN_READING_PANEL_COPY.removeBookmark
                    .replace('{surah}', nameOf(bookmark.surah))
                    .replace('{ayah}', String(bookmark.ayah))}
                  className="rounded-md p-1 text-muted-foreground transition-safe hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
