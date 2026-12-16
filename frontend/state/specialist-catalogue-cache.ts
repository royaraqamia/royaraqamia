'use client';

import { request } from '@/frontend/transport/http';
import { isBundledOrigin } from '@/shared/contracts/app-native';
import type { TeamCatalogueDocument, TeamCatalogueManifest } from '@/shared/contracts/team';

/**
 * The roster's static half, read once per document (#2328).
 *
 * The catalogue is emitted at build time to a content-hashed file, so the
 * browser keeps it forever and a deploy is the only invalidation. The manifest
 * beside it is the only thing that must be re-read: it names the current hash,
 * and it is small enough that a revalidation costs a header.
 *
 * The promise is kept for the tab's lifetime, the way the identity map is
 * (ADR-0224), so a hub → thread → back paints the cards from memory and never
 * asks twice. A failed read is cleared, so the next mount retries.
 */
let catalogue: Promise<TeamCatalogueDocument> | null = null;

/**
 * Read one public catalogue file.
 *
 * The site's files are cross-origin from the bundle, and static public files
 * answer without CORS headers, so `request()`'s live-origin rewrite turns these
 * two reads into browser CORS failures in the APK. The bundle now carries the
 * same files beside its documents, so the bundled origin reads its own copy and
 * the site keeps its same-origin request.
 */
async function readCatalogueFile<T>(path: string, cache: RequestCache): Promise<T> {
  if (typeof location === 'undefined' || !isBundledOrigin(location.origin)) {
    return request<T>(path, { cache });
  }
  const response = await fetch(path, { cache, credentials: 'same-origin' });
  if (!response.ok) throw new Error(`catalogue file responded ${response.status}`);
  return (await response.json()) as T;
}

export function loadTeamCatalogue(): Promise<TeamCatalogueDocument> {
  catalogue ??= (async () => {
    const manifest = await readCatalogueFile<TeamCatalogueManifest>('/catalogue.json', 'no-cache');
    return readCatalogueFile<TeamCatalogueDocument>(manifest.path, 'force-cache');
  })().catch((error: unknown) => {
    catalogue = null;
    throw error;
  });

  return catalogue;
}

/** Tests only: forget the document so the next call reads again. */
export function resetTeamCatalogueCache(): void {
  catalogue = null;
}
