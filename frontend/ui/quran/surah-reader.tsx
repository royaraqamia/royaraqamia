import { Fragment } from 'react';

import { cn } from '@/frontend/shared/cn';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { QuranReadingClient } from './quran-reading-client';
import { AyahAnchorHighlight } from './ayah-highlight';
import { AyahBoundary } from './ayah-boundary';
import { AyahMarkButton } from './ayah-mark-button';
import { AyahMarkGradient } from './ayah-mark-gradient';
import { AyahTafsir, QuranTafsirProvider } from './ayah-tafsir';
import { QuranViewTabs } from './quran-view-tabs';
import { ReaderContentMark } from './reader-content-mark';
import { QURAN_SURAH_COPY } from './quran-surah-copy';
import { CountedNoun } from '@/frontend/ui/shared/counted-noun';
import type { Surah, SurahSummary } from '@/shared/contracts/quran';
import type { QuranAyahMarks } from '@/shared/contracts/quran-pages';
import type { SurahTafsirRef } from '@/shared/contracts/quran-tafsir';
import type { ArabicCountForms } from '@/shared/text/arabic-count';

/** «آية»'s five forms, one line per form the copy source declares (#2331). */
const AYAH_FORMS: ArabicCountForms = {
  one: QURAN_SURAH_COPY.ayahCountOne,
  two: QURAN_SURAH_COPY.ayahCountTwo,
  few: QURAN_SURAH_COPY.ayahCountFew,
  many: QURAN_SURAH_COPY.ayahCountMany,
  other: QURAN_SURAH_COPY.ayahCountOther,
};

interface SurahReaderProps {
  surah: Surah;
  /**
   * The sura's line in the index. The header shows the revelation place and the
   * ayah count, and the text file carries neither, so it comes from the index.
   */
  summary: SurahSummary;
  /** Null when this sura has no vendored Recitation (ADR-0062). */
  audio: { ayahCount: number } | null;
  /** Null when no tafsir is vendored for this sura (ADR-0057). */
  tafsir: SurahTafsirRef | null;
  /**
   * The printed Mushaf's boundaries, keyed by the Ayah that opens each (P5). Empty
   * when this build has no vendored boundaries, in which case the reader draws the
   * text it has always drawn.
   */
  marks?: Readonly<Record<number, QuranAyahMarks>>;
  /**
   * The printed page that holds this sura's first Ayah, or null when this build
   * has no boundaries. It is the mushaf tab's door (ADR-0266).
   */
  pageHref?: string | null;
}

/**
 * One sura, ayah by ayah (ADR-0056, P1a).
 *
 * A server component: the text is vendored, so the whole sura renders into the
 * HTML at build time and reading it needs no client bundle. Each ayah is its own
 * card with a stable id, which is what a Bookmark and a Reading position point
 * at. The ayah's number closes its text inside the mushaf's own rosette
 * (`app/quran/quran.css`), and the mark beside it is the control that saves it —
 * the number itself only names the Ayah.
 *
 * The card is the seam the Tafsir fills: its body sits in the slot below each
 * Ayah's text, without rearranging the reading surface.
 *
 * Deliberately verse-by-verse rather than a Mushaf page: the page view is the
 * second tab and its own route (ADR-0266), so the verse cards stay the base
 * rendering and the printed page is a different reading of the same text.
 */
export function SurahReader({ surah, summary, audio, tafsir, marks, pageHref }: SurahReaderProps) {
  const revelation =
    summary.revelation === 'Meccan'
      ? QURAN_SURAH_COPY.revelationMeccan
      : QURAN_SURAH_COPY.revelationMedinan;

  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-3xl flex-col px-4 py-8 sm:py-12',
        // The recitation control floats over the reader, so the last Ayah has to
        // end above it rather than under it.
        audio && 'pb-32 sm:pb-36'
      )}
    >
      <ReaderContentMark />
      {/* One hero gradient, defined once: a saved Ayah's mark is filled with it,
          and every mark on the page points at this definition by id. */}
      <AyahMarkGradient />

      {pageHref ? (
        <QuranViewTabs active="ayah" ayahHref={`/quran/${summary.n}`} mushafHref={pageHref} />
      ) : null}

      <header
        data-visual="quran-surah-header"
        className="flex flex-col items-center gap-2 text-center"
      >
        <div data-visual="quran-surah-title">
          <SectionTitle as="h1">
            <SectionTitleHighlight>{summary.name}</SectionTitleHighlight>
          </SectionTitle>
        </div>
        <p data-visual="quran-surah-meta" className="text-xs text-muted-foreground">
          {revelation} · <CountedNoun count={summary.ayahCount} forms={AYAH_FORMS} />
        </p>
      </header>

      <QuranReadingClient surah={summary.n} bismillah={surah.bismillah} audio={audio}>
        <AyahAnchorHighlight />
        <QuranTafsirProvider tafsir={tafsir}>
          {surah.ayahs.map((ayah, position) => {
            const number = position + 1;
            // The number and the mark close the Ayah, so they stay on the line the
            // text ends on: the last word travels with them rather than leaving
            // them alone on a line of their own.
            const lastSpace = ayah.lastIndexOf(' ');
            const head = lastSpace === -1 ? '' : ayah.slice(0, lastSpace + 1);
            const lastWord = lastSpace === -1 ? ayah : ayah.slice(lastSpace + 1);

            const mark = marks?.[number];

            return (
              <Fragment key={number}>
                {mark ? (
                  <AyahBoundary
                    marks={mark}
                    pageLabel={QURAN_SURAH_COPY.boundaryPage}
                    juzLabel={QURAN_SURAH_COPY.boundaryJuz}
                    hizbLabel={QURAN_SURAH_COPY.boundaryHizb}
                    sajdaObligatory={QURAN_SURAH_COPY.sajdaObligatory}
                    sajdaRecommended={QURAN_SURAH_COPY.sajdaRecommended}
                  />
                ) : null}
                <article
                  data-ayah-card={number}
                  className="rounded-2xl border border-border/60 bg-card/50 px-4 py-4 shadow-xs sm:px-5"
                >
                  <p
                    id={`ayah-${number}`}
                    data-ayah={number}
                    className="quran-ayah-anchor font-quran max-sm:text-2xl/[2.4] sm:text-3xl/[2.5] text-foreground"
                  >
                    {head}
                    <span className="ayah-tail">
                      {lastWord}
                      <span className="ayah-marker" data-ayah-marker={number}>
                        <span className="ayah-marker-number">{number}</span>
                      </span>
                      <AyahMarkButton number={number} />
                    </span>
                  </p>

                  <div data-tafsir-slot={number}>
                    <AyahTafsir ayah={number} />
                  </div>
                </article>
              </Fragment>
            );
          })}
        </QuranTafsirProvider>
      </QuranReadingClient>
    </div>
  );
}
