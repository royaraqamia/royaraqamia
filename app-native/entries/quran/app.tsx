'use client';

import { AppProviders } from '../../app-providers';
import { PlainFrame } from '../../page-frame';
import { QuranIndexPage } from '@/frontend/ui/quran/quran-index';
import { pageStarts, type QuranPagesAsset } from '@/shared/contracts/quran-pages';
import { QURAN_SEARCH_PATH, type QuranSearchRef } from '@/shared/contracts/quran-search';
import type { QuranIndex } from '@/shared/contracts/quran';

import indexJson from '@/public/quran/meta/index.json';
import pagesJson from '@/public/quran/meta/pages.json';
import searchManifest from '@/public/quran/search/manifest.json';

/**
 * `/quran` (#2505): the sura index.
 *
 * The site's page reads these files at build time (`backend/loaders/quran.ts`,
 * `quran-pages.ts`, `quran-search.ts`) because the text is vendored (ADR-0057).
 * The bundle is the same build under a different target, so the three small
 * files the first frame needs are inlined the same way: the list paints with no
 * read and no spinner. The search corpus itself stays a file the search field
 * fetches on first use — that is what `QuranSearch` already does with `path`.
 */
const index = indexJson as unknown as QuranIndex;
const pages = pagesJson as unknown as QuranPagesAsset;
const search: QuranSearchRef = {
  path: searchManifest.path || QURAN_SEARCH_PATH,
  version: searchManifest.sha256.slice(0, 8),
  bytes: searchManifest.bytes,
  ayahs: searchManifest.ayahs,
};

export function QuranDocument() {
  return (
    <AppProviders>
      <PlainFrame className="quran-faces">
        <QuranIndexPage index={index} search={search} pages={pageStarts(pages)} />
      </PlainFrame>
    </AppProviders>
  );
}
