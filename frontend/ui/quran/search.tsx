'use client';

import Link from 'next/link';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';

import { loadSearchCorpus } from '@/frontend/api/quran/search';
import { SearchField } from '@/frontend/ui/shared/search-field';
import { CountedNoun } from '@/frontend/ui/shared/counted-noun';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { quranScreenScope } from './quran-screen-scope';
import { QURAN_INDEX_COPY } from './quran-index-copy';
import { SurahIndexList } from './surah-index-list';
import { useQuranPages } from './quran-pages-context';
import { useQuranView } from './view-preference';
import { pageOfStarts } from '@/shared/contracts/quran-pages';
import { arabicCount, type ArabicCountForms } from '@/shared/text/arabic-count';
import {
  QURAN_SEARCH_MIN_QUERY,
  QURAN_SEARCH_PAGE_SIZE,
  findAyahPositions,
  markQuranMatch,
  normalizeArabic,
  normalizeLoose,
  surahAyahOf,
  type QuranSearchRef,
} from '@/shared/contracts/quran-search';
import type { SurahSummary } from '@/shared/contracts/quran';

/** What the field is doing about the index, which is a fact the reader is owed. */
type CorpusState = 'idle' | 'loading' | 'ready' | 'failed';

export interface QuranSearchCopy {
  placeholder: string;
  label: string;
  cancel: string;
  loading: string;
  failed: string;
  unavailable: string;
  /** `{surahs}، و{ayahs}`, filled with one form of each counted noun below. */
  count: string;
  countSurahs: ArabicCountForms;
  countAyahs: ArabicCountForms;
  noResults: string;
  showMore: string;
  resultsLabel: string;
  retry: string;
  surahLabel: string;
  ayahLabel: string;
  emptyList: string;
  revelationMeccan: string;
  revelationMedinan: string;
  ayahCount: ArabicCountForms;
}

/** «آية»'s five forms, read from the index's copy source. */
const AYAH_FORMS: ArabicCountForms = {
  one: QURAN_INDEX_COPY.ayahCountOne,
  two: QURAN_INDEX_COPY.ayahCountTwo,
  few: QURAN_INDEX_COPY.ayahCountFew,
  many: QURAN_INDEX_COPY.ayahCountMany,
  other: QURAN_INDEX_COPY.ayahCountOther,
};

const DEFAULT_COPY: QuranSearchCopy = {
  placeholder: QURAN_INDEX_COPY.searchPlaceholder,
  label: QURAN_INDEX_COPY.searchLabel,
  cancel: QURAN_INDEX_COPY.cancelSearch,
  loading: QURAN_INDEX_COPY.searchLoading,
  failed: QURAN_INDEX_COPY.searchFailed,
  unavailable: QURAN_INDEX_COPY.searchUnavailable,
  count: QURAN_INDEX_COPY.searchCount,
  countSurahs: {
    one: QURAN_INDEX_COPY.searchSurahsOne,
    two: QURAN_INDEX_COPY.searchSurahsTwo,
    few: QURAN_INDEX_COPY.searchSurahsFew,
    many: QURAN_INDEX_COPY.searchSurahsMany,
    other: QURAN_INDEX_COPY.searchSurahsOther,
  },
  countAyahs: {
    one: QURAN_INDEX_COPY.searchAyahsOne,
    two: QURAN_INDEX_COPY.searchAyahsTwo,
    few: QURAN_INDEX_COPY.searchAyahsFew,
    many: QURAN_INDEX_COPY.searchAyahsMany,
    other: QURAN_INDEX_COPY.searchAyahsOther,
  },
  noResults: QURAN_INDEX_COPY.searchNoResults,
  showMore: QURAN_INDEX_COPY.searchShowMore,
  resultsLabel: QURAN_INDEX_COPY.searchResultsLabel,
  retry: QURAN_INDEX_COPY.searchRetry,
  surahLabel: QURAN_INDEX_COPY.surahLabel,
  ayahLabel: QURAN_INDEX_COPY.ayahLabel,
  emptyList: QURAN_INDEX_COPY.emptyList,
  revelationMeccan: QURAN_INDEX_COPY.revelationMeccan,
  revelationMedinan: QURAN_INDEX_COPY.revelationMedinan,
  ayahCount: AYAH_FORMS,
};

interface QuranSearchProps {
  surahs: readonly SurahSummary[];
  /** Null when this build has no search asset: the name filter still answers. */
  search: QuranSearchRef | null;
  copy?: QuranSearchCopy;
}

/**
 * One field, two answers (P4).
 *
 * The sura list narrows by name, as it always has, and the Ayat answer a text
 * query — the two are one surface because a reader typing «الكهف» means the sura
 * while a reader typing «سبع سماوات» means the Ayat, and asking them to choose a
 * mode first is asking them to know the answer.
 *
 * The index is fetched on the first focus, never with the page: it is the whole
 * text (1.3 MiB raw, 257 KiB compressed), and a reader who came to the sura list
 * should not pay for a search they did not make. Once fetched it is folded once
 * and held for the session, so a second query is a substring scan over 6,236
 * strings — sub-millisecond, and the reason there is no worker behind this.
 *
 * The states are deliberately distinct. A failed fetch says the search could not
 * load, never «لا نتائج»: a reader must not be told the text does not contain what
 * it could not read.
 */
export function QuranSearch({ surahs, search, copy = DEFAULT_COPY }: QuranSearchProps) {
  const [query, setQuery] = useState('');
  const [corpusState, setCorpusState] = useState<CorpusState>('idle');
  const [corpus, setCorpus] = useState<Awaited<ReturnType<typeof loadSearchCorpus>> | null>(null);
  const [shown, setShown] = useState(QURAN_SEARCH_PAGE_SIZE);
  // One request per asset version, however many times focus and typing arrive.
  const requested = useRef(false);

  // The index's own registration. This is the client half the index always
  // mounts (`QuranIndexPage` is a server component), so both `/quran` and the
  // homepage tab name the screen without either paying for a wrapper
  // (ADR-0181, #1420).
  useScreenScope(quranScreenScope());

  const ensureCorpus = useCallback(() => {
    if (!search || requested.current) return;
    requested.current = true;
    setCorpusState('loading');
    loadSearchCorpus(search)
      .then((loaded) => {
        setCorpus(loaded);
        setCorpusState('ready');
      })
      .catch(() => {
        // Forgetting the attempt is what lets «إعادة المحاولة» mean something.
        requested.current = false;
        setCorpusState('failed');
      });
  }, [search]);

  const counts = useMemo(() => surahs.map((surah) => surah.ayahCount), [surahs]);
  const folded = normalizeArabic(query);
  const longEnough = folded.length >= QURAN_SEARCH_MIN_QUERY;

  const matchedSurahs = useMemo(
    () =>
      folded ? surahs.filter((surah) => normalizeArabic(surah.name).includes(folded)) : surahs,
    [folded, surahs]
  );

  const result = useMemo(() => {
    if (!corpus || !longEnough) return null;
    // The page is all that is drawn; how much there is behind it comes back as
    // `total`, so the status can name the whole answer and «عرض المزيد» is gated
    // on that rather than on a page's worth of positions.
    return findAyahPositions(corpus.exact, corpus.loose, query, shown);
  }, [corpus, longEnough, query, shown]);

  const groups = useMemo(() => {
    if (!corpus || !result || result.positions.length === 0) return [];
    const needle = result.loose ? normalizeLoose(query) : folded;
    const visible = result.positions.slice(0, shown);

    const bySurah = new Map<number, { ayah: number; body: ReactNode }[]>();
    for (const position of visible) {
      const place = surahAyahOf(position, counts);
      const text = corpus.ayahs[position];
      if (!place || !text) continue;

      const match = markQuranMatch(text, needle, result.loose);
      const body = match ? (
        <>
          {match.before}
          <mark className="ayah-search-mark">{match.match}</mark>
          {match.after}
        </>
      ) : (
        text
      );

      const hits = bySurah.get(place.surah);
      if (hits) hits.push({ ayah: place.ayah, body });
      else bySurah.set(place.surah, [{ ayah: place.ayah, body }]);
    }

    return [...bySurah.entries()].map(([surah, hits]) => ({ surah, hits }));
  }, [corpus, counts, folded, query, result, shown]);

  // The whole answer, not the page: a reader judging whether to keep looking is
  // owed the true number of matching Ayat.
  const total = result?.total ?? 0;
  const nameOf = (surah: number) => surahs[surah - 1]?.name ?? '';
  const pages = useQuranPages();
  const view = useQuranView();

  /**
   * The address a hit opens. The sura is the default; a reader who chose the
   * printed page is taken to the page that holds the Ayah, at its id there.
   */
  const hrefFor = (surah: number, ayah: number) => {
    const page = view === 'mushaf' && pages ? pageOfStarts(pages, surah, ayah) : null;
    return page ? `/quran/page/${page}#ayah-${surah}-${ayah}` : `/quran/${surah}#ayah-${ayah}`;
  };

  /** A sura row opens the sura, or its first page, and never an Ayah in between. */
  const surahHref = (surah: number) => {
    const page = view === 'mushaf' && pages ? pageOfStarts(pages, surah, 1) : null;
    return page ? `/quran/page/${page}#ayah-${surah}-1` : `/quran/${surah}`;
  };

  const status = (() => {
    if (!longEnough) return '';
    if (!search) return copy.unavailable;
    if (corpusState === 'loading') return copy.loading;
    if (corpusState === 'failed') return copy.failed;
    if (corpusState === 'ready') {
      return copy.count
        .replace('{surahs}', arabicCount(matchedSurahs.length, copy.countSurahs))
        .replace('{ayahs}', arabicCount(total, copy.countAyahs));
    }
    return '';
  })();

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute inset-s-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground/40"
          aria-hidden="true"
        />
        <SearchField
          name="q"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setShown(QURAN_SEARCH_PAGE_SIZE);
            ensureCorpus();
          }}
          onFocus={ensureCorpus}
          data-visual="quran-search"
          placeholder={copy.placeholder}
          aria-label={copy.label}
          // Arabic is the input, so the keyboard should be Arabic; the text is not
          // a name, so no browser autofill. An empty field is RTL, which is what
          // puts the placeholder on the right; once there is a value, `auto` lets
          // a Latin query keep its own direction instead of forcing Arabic's.
          dir={query ? 'auto' : 'rtl'}
        />

        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setShown(QURAN_SEARCH_PAGE_SIZE);
            }}
            className="absolute inset-e-3 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-muted-foreground/20 text-muted-foreground transition-colors hover:bg-muted-foreground/30"
            aria-label={copy.cancel}
          >
            <X className="size-3" />
          </button>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
        {status}
      </p>

      {longEnough && corpusState === 'failed' ? (
        <p className="rounded-2xl border border-border/60 bg-card/60 p-4 text-center text-sm text-muted-foreground">
          <button type="button" onClick={ensureCorpus} className="quran-search-retry">
            {copy.retry}
          </button>
        </p>
      ) : null}

      <SurahIndexList
        surahs={matchedSurahs}
        href={(surah) => surahHref(surah.n)}
        copy={{
          emptyList: copy.emptyList,
          revelationMeccan: copy.revelationMeccan,
          revelationMedinan: copy.revelationMedinan,
          ayahCount: copy.ayahCount,
        }}
      />

      {groups.length > 0 ? (
        <section
          aria-label={copy.resultsLabel}
          className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-card/40 p-4"
        >
          {groups.map((group) => (
            <div key={group.surah} className="flex flex-col gap-2">
              <p className="text-xs font-bold text-muted-foreground">
                {copy.surahLabel} {nameOf(group.surah)} ·{' '}
                <CountedNoun count={group.hits.length} forms={copy.ayahCount} />
              </p>
              <ul className="flex flex-col gap-2">
                {group.hits.map((hit) => (
                  <li key={`${group.surah}-${hit.ayah}`}>
                    <Link
                      href={hrefFor(group.surah, hit.ayah)}
                      className="flex flex-col gap-1 rounded-xl border border-border/50 bg-background/60 px-3 py-2.5 transition-safe hover:border-border/90 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                    >
                      <span className="text-[11px] text-muted-foreground">
                        {copy.ayahLabel} <span className="font-heading">{hit.ayah}</span>
                      </span>
                      <span className="font-quran text-xl leading-[2] text-foreground">
                        {hit.body}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {result && result.total > shown ? (
            <button
              type="button"
              onClick={() => setShown((current) => current + QURAN_SEARCH_PAGE_SIZE)}
              className="self-center rounded-full border border-border/60 px-4 py-1.5 text-xs font-bold text-muted-foreground transition-safe hover:border-primary/50 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
            >
              {copy.showMore}
            </button>
          ) : null}
        </section>
      ) : null}

      {longEnough && corpusState === 'ready' && total === 0 ? (
        <p className="text-center text-sm text-muted-foreground">{copy.noResults}</p>
      ) : null}
    </div>
  );
}
