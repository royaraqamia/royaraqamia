/**
 * The Mushaf's boundaries, as `public/quran/meta/pages.json` stores them (P5).
 *
 * The reader shows the text Ayah by Ayah and, since #2383, also as the printed
 * page it belongs to (`/quran/page/[n]`). What is exact, and what this describes,
 * is *where* the printed Madani Mushaf puts its boundaries: 604 page starts, 30
 * juz, 60 hizb and 15 sajdah. A boundary is carried by the Ayah it names, so the
 * marks travel with the text instead of with a second copy of it.
 *
 * A page's *contents* are therefore the printed page's; the line setting inside it
 * is the reader's own, because KFGQPC's line-exact layout is still unlicensed
 * (ADR-0057, ADR-0108, ADR-0266).
 *
 * The file is produced by `scripts/vendor-quran-pages.mjs` from the same Tanzil
 * metadata the sura list comes from, under the same notice (ADR-0057), and guarded
 * by `scripts/__tests__/quran-pages.test.mjs`.
 */

/** A page, juz or hizb and the Ayah it opens on. `n` is its 1-based number. */
export interface QuranBoundary {
  n: number;
  surah: number;
  ayah: number;
}

/**
 * A sajdah Ayah. `obligatory` is the four the madhhabs agree on; `recommended` is
 * the rest, and the reader says which, because it decides whether a prostration is
 * owed or offered.
 */
export interface QuranSajda {
  surah: number;
  ayah: number;
  type: 'obligatory' | 'recommended';
}

export interface QuranPagesAsset {
  source: string;
  licence: string;
  /** The verbatim Tanzil notice this asset travels with, like every derived file. */
  notice: string;
  pages: QuranBoundary[];
  juzs: QuranBoundary[];
  hizbs: QuranBoundary[];
  sajdas: QuranSajda[];
}

/** The marks one Ayah carries, if it carries any. */
export interface QuranAyahMarks {
  /** The page this Ayah opens, when it opens one. */
  page?: number;
  juz?: number;
  hizb?: number;
  sajda?: QuranSajda['type'];
}

/** The printed Madani Mushaf's page count: the whole range a jump control accepts. */
export const QURAN_PAGE_COUNT = 604;

/**
 * What each of one sura's Ayat carries, keyed by Ayah number.
 *
 * A mark belongs to the Ayah that opens the range, so an Ayah with no mark is
 * simply inside one. The reader renders the marks it is handed and invents none.
 */
export function marksForSurah(
  asset: QuranPagesAsset,
  surah: number
): Record<number, QuranAyahMarks> {
  const marks: Record<number, QuranAyahMarks> = {};

  const add = (ayah: number, mark: QuranAyahMarks) => {
    marks[ayah] = { ...marks[ayah], ...mark };
  };

  for (const page of asset.pages) {
    if (page.surah === surah) add(page.ayah, { page: page.n });
  }
  for (const juz of asset.juzs) {
    if (juz.surah === surah) add(juz.ayah, { juz: juz.n });
  }
  for (const hizb of asset.hizbs) {
    if (hizb.surah === surah) add(hizb.ayah, { hizb: hizb.n });
  }
  for (const sajda of asset.sajdas) {
    if (sajda.surah === surah) add(sajda.ayah, { sajda: sajda.type });
  }

  return marks;
}

/**
 * The page starts as one flat `[surah, ayah, surah, ayah, …]` array.
 *
 * The jump control is a client component on the index page, so this crosses the
 * server/client boundary: 1,208 numbers rather than 604 objects, and the control
 * reads its pair by offset.
 */
export function pageStarts(asset: QuranPagesAsset): number[] {
  return asset.pages.flatMap((page) => [page.surah, page.ayah]);
}

/** Where a page begins, or null when the number names no page. */
export function pageStart(asset: QuranPagesAsset, page: number): QuranBoundary | null {
  if (!Number.isInteger(page) || page < 1 || page > QURAN_PAGE_COUNT) return null;
  return asset.pages.find((candidate) => candidate.n === page) ?? null;
}

/**
 * One page's span: the Ayah it opens on, and the Ayah the next page opens on
 * (exclusive). The last page has no successor, so its end is null and the text
 * runs to the end of the Quran.
 *
 * A page can open mid-sura and close in the next one; that is the printed book's
 * unit, and the page view renders it whole rather than clipping it to a sura.
 */
export function pageRange(
  asset: QuranPagesAsset,
  page: number
): { start: QuranBoundary; end: QuranBoundary | null } | null {
  const start = pageStart(asset, page);
  if (!start) return null;
  return { start, end: page < QURAN_PAGE_COUNT ? pageStart(asset, page + 1) : null };
}

/**
 * The printed page an Ayah falls on, or null when the Ayah is not in the asset.
 *
 * Pages are stored by their opening Ayah, so this is the last page whose opening
 * does not follow the Ayah asked for. A caller that already holds the page opens
 * it directly; this is for a jump from an Ayah the reader is looking at.
 */
export function pageOf(asset: QuranPagesAsset, surah: number, ayah: number): number | null {
  if (!Number.isInteger(surah) || !Number.isInteger(ayah) || ayah < 1) return null;
  const key = surah * 1000 + ayah;
  let found: number | null = null;

  for (const page of asset.pages) {
    if (page.surah * 1000 + page.ayah <= key) found = page.n;
    else break;
  }

  return found;
}

/**
 * `pageOf` for the flat `[surah, ayah, …]` form a client component is handed,
 * so a link can open the page that holds the Ayah without the whole asset.
 */
export function pageOfStarts(
  starts: readonly number[],
  surah: number,
  ayah: number
): number | null {
  if (!Number.isInteger(surah) || !Number.isInteger(ayah) || ayah < 1) return null;
  const key = surah * 1000 + ayah;
  let found: number | null = null;

  for (let offset = 0; offset + 1 < starts.length; offset += 2) {
    const pageSurah = starts[offset];
    const pageAyah = starts[offset + 1];
    if (pageSurah === undefined || pageAyah === undefined) break;
    if (pageSurah * 1000 + pageAyah <= key) found = offset / 2 + 1;
    else break;
  }

  return found;
}
