import Link from 'next/link';
import { Fragment } from 'react';

import type { QuranPageContent } from '@/shared/contracts/quran-page';
import { QURAN_SURAH_COPY } from './quran-surah-copy';
import { QURAN_PAGE_COPY } from './quran-page-copy';
import { AyahAnchorHighlight } from './ayah-highlight';
import { AyahBoundary } from './ayah-boundary';
import { AyahMarkButton } from './ayah-mark-button';
import { AyahMarkGradient } from './ayah-mark-gradient';
import { PageSegment } from './page-segment';
import { QuranPageAudio } from './quran-page-audio';
import { QuranViewTabs } from './quran-view-tabs';
import { QURAN_PAGE_COUNT } from '@/shared/contracts/quran-pages';

/**
 * One printed page of the Mushaf (ADR-0266).
 *
 * The page's contents are the printed page's: the Ayat between this page's
 * opening and the next one's, across suras as the book has them. Its line setting
 * is the reader's own face and measure — the KFGQPC line-exact layout is still
 * unlicensed (ADR-0057, ADR-0108) — so nothing here claims to be a facsimile, and
 * a page is never fixed to fifteen lines.
 *
 * The Ayah number stays the rosette the sura page draws, and on this page it is
 * also the Tafsir's door: a page has room for the text, not for a repeated
 * control under every Ayah, and the study still opens at that Ayah's address.
 */
export function QuranPage({ page }: { page: QuranPageContent }) {
  const first = page.segments[0];
  const firstAyah = first?.ayahs[0];
  if (!first || !firstAyah) return null;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col px-4 py-8 pb-32 sm:py-12 sm:pb-36">
      <AyahAnchorHighlight />
      <AyahMarkGradient />
      <QuranViewTabs
        active="mushaf"
        ayahHref={`/quran/${first.surah}`}
        mushafHref={`/quran/page/${page.number}`}
      />

      <h1 className="sr-only">{QURAN_PAGE_COPY.pageTitle}</h1>

      <QuranPageAudio
        page={page.number}
        surah={first.surah}
        ayahCount={first.ayahCount}
        startAyah={firstAyah.ayah}
      />

      <p className="mushaf-page-hint">{QURAN_PAGE_COPY.tafsirHint}</p>

      <article
        className="mushaf-page"
        data-visual="quran-page"
        aria-label={QURAN_PAGE_COPY.pagePosition
          .replace('{page}', String(page.number))
          .replace('{count}', String(QURAN_PAGE_COUNT))}
      >
        {page.segments.map((segment) => (
          <section key={segment.surah} className="mushaf-page-segment">
            {segment.fromAyah === 1 ? (
              <header className="mushaf-page-surah">
                <h2>{QURAN_PAGE_COPY.surahInPage.replace('{surah}', segment.name)}</h2>
              </header>
            ) : null}
            {segment.fromAyah === 1 && segment.bismillah ? (
              <p className="mushaf-page-bismillah font-quran">{segment.bismillah}</p>
            ) : null}

            <PageSegment surah={segment.surah}>
              <div className="mushaf-page-text font-quran">
                {segment.ayahs.map(({ ayah, text }) => {
                  const marks = segment.marks[ayah];
                  // The page's own opening is the page; the footer says so.
                  const boundaries = marks
                    ? {
                        juz: marks.juz,
                        hizb: marks.hizb,
                        sajda: marks.sajda,
                      }
                    : null;

                  return (
                    <Fragment key={ayah}>
                      {boundaries && (boundaries.juz || boundaries.hizb || boundaries.sajda) ? (
                        <AyahBoundary
                          marks={boundaries}
                          pageLabel={QURAN_SURAH_COPY.boundaryPage}
                          juzLabel={QURAN_SURAH_COPY.boundaryJuz}
                          hizbLabel={QURAN_SURAH_COPY.boundaryHizb}
                          sajdaObligatory={QURAN_SURAH_COPY.sajdaObligatory}
                          sajdaRecommended={QURAN_SURAH_COPY.sajdaRecommended}
                        />
                      ) : null}
                      <span id={`ayah-${segment.surah}-${ayah}`} className="mushaf-ayah">
                        <span data-ayah={ayah} className="mushaf-ayah-text">
                          {text}
                        </span>
                        <span className="ayah-tail">
                          {segment.tafsir ? (
                            <a
                              href={`/quran/${segment.surah}?tafsir=${ayah}#ayah-${ayah}`}
                              data-ayah-marker={ayah}
                              data-tafsir-ayah={ayah}
                              aria-label={QURAN_PAGE_COPY.tafsirAyah.replace(
                                '{ayah}',
                                String(ayah)
                              )}
                              className="ayah-marker mushaf-ayah-marker"
                            >
                              <span className="ayah-marker-number">{ayah}</span>
                            </a>
                          ) : (
                            <span className="ayah-marker" data-ayah-marker={ayah}>
                              <span className="ayah-marker-number">{ayah}</span>
                            </span>
                          )}
                          <AyahMarkButton number={ayah} />
                        </span>{' '}
                      </span>
                    </Fragment>
                  );
                })}
              </div>
            </PageSegment>
          </section>
        ))}

        <footer className="mushaf-page-footer">
          <span>{QURAN_PAGE_COPY.pageFooter.replace('{page}', String(page.number))}</span>
        </footer>
      </article>

      <nav aria-label={QURAN_PAGE_COPY.pageNav} className="mushaf-page-nav">
        {page.number > 1 ? (
          <Link href={`/quran/page/${page.number - 1}`} rel="prev" className="mushaf-page-step">
            {QURAN_PAGE_COPY.previousPage}
          </Link>
        ) : (
          <span className="mushaf-page-step mushaf-page-step-off">
            {QURAN_PAGE_COPY.previousPage}
          </span>
        )}
        {page.number < QURAN_PAGE_COUNT ? (
          <Link href={`/quran/page/${page.number + 1}`} rel="next" className="mushaf-page-step">
            {QURAN_PAGE_COPY.nextPage}
          </Link>
        ) : (
          <span className="mushaf-page-step mushaf-page-step-off">{QURAN_PAGE_COPY.nextPage}</span>
        )}
      </nav>
    </div>
  );
}
