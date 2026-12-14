/**
 * The vendored Tafsir, as the build ships it (ADR-0057).
 *
 * One edition is stored, keyed by slug, so a second is a data addition rather
 * than a redesign. The files are produced by `scripts/vendor-quran-tafsir.mjs`
 * and read by `backend/loaders/quran-tafsir.ts`; the reader fetches one sura's
 * file the first time a reader opens a tafsir on it.
 */

/** One Ayah's tafsir, or `null` when the edition does not cover it. */
export interface QuranTafsirAyah {
  ayah: number;
  text: string | null;
}

/** One sura's tafsir, verbatim from the source. */
export interface QuranSurahTafsir {
  edition: string;
  surah: number;
  name: string;
  ayahCount: number;
  /** The edition's own credit, as the source publishes it. */
  attribution: string | null;
  source: string;
  licence: string;
  ayat: QuranTafsirAyah[];
}

/** The edition's line in `index.json`. */
export interface QuranTafsirEdition {
  id: string;
  name: string;
  author: string | null;
  licence: string;
  licenceUrl: string;
  source: string;
  corpus: string;
  attribution: string | null;
  suras: number;
  ayat: number;
  covered: number;
  bytes: number;
  complete: boolean;
}

export interface QuranTafsirIndex {
  editions: QuranTafsirEdition[];
}

/** One sura's entry in the edition's `manifest.json`. */
export interface QuranTafsirManifestSurah {
  surah: number;
  bytes: number;
  sha256: string;
  covered: number;
  missing: number;
  attribution: string | null;
}

export interface QuranTafsirManifest {
  edition: string;
  holder: string;
  holderAr: string;
  licence: string;
  licenceUrl: string;
  source: string;
  corpus: string;
  suras: number;
  ayat: number;
  covered: number;
  bytes: number;
  complete: boolean;
  surahs: QuranTafsirManifestSurah[];
}

/**
 * What the reader needs to offer a tafsir on one sura: where the file is, the
 * credit it must carry, and the hash that makes the URL safe to cache forever.
 */
export interface SurahTafsirRef {
  edition: string;
  /** `/quran/tafsir/<slug>/<surah3>.json` */
  path: string;
  /** The file's `?v=`, so a re-vendor is a new key in every cache. */
  version: string;
  attribution: string | null;
  licence: string;
  licenceUrl: string;
  source: string;
}

/**
 * One sura's reference, from the edition's line and the manifest.
 *
 * The server reads the two files and the app target fetches them from the
 * bundle (#2505); both call this, so the URL, the version and the credit a
 * reader sees are decided once. Null when the edition does not cover the sura,
 * which is the surface's cue to draw no control rather than a dead one.
 */
export function surahTafsirRef(input: {
  number: number;
  edition: QuranTafsirEdition | null;
  manifest: QuranTafsirManifest | null;
}): SurahTafsirRef | null {
  const { number, edition, manifest } = input;
  if (!edition) return null;

  const entry = manifest?.surahs.find((surah) => surah.surah === number);
  if (!entry) return null;

  return {
    edition: edition.id,
    path: `/quran/tafsir/${edition.id}/${String(number).padStart(3, '0')}.json`,
    version: entry.sha256.slice(0, 8),
    attribution: entry.attribution ?? edition.attribution,
    licence: edition.licence,
    licenceUrl: edition.licenceUrl,
    source: edition.source,
  };
}
