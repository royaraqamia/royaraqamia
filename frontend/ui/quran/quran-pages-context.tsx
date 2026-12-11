'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * The printed pages' starts, once per index page.
 *
 * The index hands the same 1,208 numbers to every control that can answer with a
 * page — the jump field, the reader's places, a search result, a sura row — and
 * they travel through one provider so the document carries them once instead of
 * once per control (#2383).
 */
const QuranPagesContext = createContext<readonly number[] | null>(null);

export function QuranPagesProvider({
  pages,
  children,
}: {
  /** Flat `[surah, ayah, …]`; empty when this build has no boundaries. */
  pages: readonly number[];
  children: ReactNode;
}) {
  return <QuranPagesContext.Provider value={pages}>{children}</QuranPagesContext.Provider>;
}

/** The starts the index holds, or null outside its provider. */
export function useQuranPages(): readonly number[] | null {
  return useContext(QuranPagesContext);
}
