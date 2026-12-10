'use client';

import { request } from '@/frontend/transport/http';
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

export function loadTeamCatalogue(): Promise<TeamCatalogueDocument> {
  catalogue ??= (async () => {
    const manifest = await request<TeamCatalogueManifest>('/catalogue.json', { cache: 'no-cache' });
    return request<TeamCatalogueDocument>(manifest.path, { cache: 'force-cache' });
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
