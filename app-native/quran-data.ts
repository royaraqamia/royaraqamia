/**
 * The Quran's vendored files, read from the bundle (#2505).
 *
 * The site reads these off disk at build time (`backend/loaders/*`), because the
 * text is a fixed asset with no database and no API (ADR-0057). The app target
 * cannot read disk, so `scripts/native-build.mjs` copies `public/quran` into
 * `capacitor-web/quran` and the documents read the same URLs from
 * `https://localhost`: one copy of the corpus, the same paths the site serves,
 * and nothing about the reading experience depending on the network.
 *
 * A missing file is the same failure the site's loader treats as absent (no
 * tafsir, no recitation, no boundaries), except for the text itself: a bundle
 * without it is a build defect, and the document draws its own failure face.
 */

import type { QuranIndex, Surah } from '@/shared/contracts/quran';
import type { QuranSurahAudio } from '@/shared/contracts/quran-audio';
import type { QuranPagesAsset } from '@/shared/contracts/quran-pages';
import { QURAN_SEARCH_PATH, type QuranSearchRef } from '@/shared/contracts/quran-search';
import {
  surahTafsirRef,
  type QuranTafsirEdition,
  type QuranTafsirIndex,
  type QuranTafsirManifest,
  type SurahTafsirRef,
} from '@/shared/contracts/quran-tafsir';

/** The one edition the reader ships, beside the one the site's loaders name. */
const AUDIO_EDITION = 'ar.alafasy';
const TAFSIR_EDITION = 'moyassar';

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} responded ${response.status}`);
  return (await response.json()) as T;
}

/** The same read, with absence as a value: the site's loaders return null here. */
async function readOptionalJson<T>(path: string): Promise<T | null> {
  try {
    return await readJson<T>(path);
  } catch {
    return null;
  }
}

const surahPath = (number: number) => `/quran/surah/${String(number).padStart(3, '0')}.json`;

/** The 114 suras, in the order of the text. */
export function loadQuranIndex(): Promise<QuranIndex> {
  return readJson<QuranIndex>('/quran/meta/index.json');
}

/** The printed Mushaf's boundaries, or null when this build has none. */
export function loadQuranPages(): Promise<QuranPagesAsset | null> {
  return readOptionalJson<QuranPagesAsset>('/quran/meta/pages.json');
}

/** One sura's text, or null when the number names no sura. */
export async function loadSurah(number: number): Promise<Surah | null> {
  if (!Number.isInteger(number) || number < 1 || number > 114) return null;
  return readOptionalJson<Surah>(surahPath(number));
}

/** Whether a sura has a Recitation, and its Ayah count (ADR-0062). */
export async function loadSurahAudio(
  number: number
): Promise<{ ayahCount: number; bytes: number } | null> {
  if (!Number.isInteger(number) || number < 1 || number > 114) return null;
  const manifest = await readOptionalJson<QuranSurahAudio>(
    `/quran/audio/${AUDIO_EDITION}/${String(number).padStart(3, '0')}.json`
  );
  return manifest === null ? null : { ayahCount: manifest.ayahCount, bytes: manifest.bytes };
}

/** What the index page needs to offer text search, or null when nothing is built. */
export async function loadQuranSearchRef(): Promise<QuranSearchRef | null> {
  interface SearchManifest {
    path: string;
    ayahs: number;
    bytes: number;
    sha256: string;
  }
  const manifest = await readOptionalJson<SearchManifest>('/quran/search/manifest.json');
  if (!manifest) return null;
  return {
    path: manifest.path || QURAN_SEARCH_PATH,
    version: manifest.sha256.slice(0, 8),
    bytes: manifest.bytes,
    ayahs: manifest.ayahs,
  };
}

/** One sura's Tafsir reference, from the edition's line and the manifest. */
export async function loadSurahTafsirRef(number: number): Promise<SurahTafsirRef | null> {
  const [index, manifest] = await Promise.all([
    readOptionalJson<QuranTafsirIndex>(`/quran/tafsir/${TAFSIR_EDITION}/index.json`),
    readOptionalJson<QuranTafsirManifest>(`/quran/tafsir/${TAFSIR_EDITION}/manifest.json`),
  ]);
  const edition: QuranTafsirEdition | null =
    index?.editions.find((candidate) => candidate.id === TAFSIR_EDITION) ?? null;
  return surahTafsirRef({ number, edition, manifest });
}
