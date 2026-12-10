import {
  TEAM_GITHUB_APP_ID,
  TEAM_GITHUB_APP_NAME,
  type TeamCatalogueEntry,
} from '@/shared/contracts/team';

import { specialistAppName } from './specialist-app-registry';
import { WAVE_1_SPECIALISTS } from './specialist-catalogue-wave-1';
import { WAVE_2_SPECIALISTS } from './specialist-catalogue-wave-2';
import { WAVE_3_SPECIALISTS } from './specialist-catalogue-wave-3';

/**
 * The roster as a build artifact (#2328).
 *
 * The catalogue is code, identical for every member and changed only by a
 * deploy. So its public half is emitted at build time to a content-hashed file
 * (`/catalogue/specialists.<hash>.json`) and served `immutable`: the roster's
 * size then costs a deploy, not a page open, which is the only shape that
 * survives a catalogue of hundreds.
 *
 * This module is the artifact's single source. It imports the waves and the app
 * registry and nothing else — no database, no tool registry, no `next` module —
 * so a build script can bundle it and the contract test can compare it with the
 * catalogue's own projection. The member's half (which apps are connected) never
 * enters this document; it travels on `GET /api/chats/specialists`.
 */

function entryOf(entry: (typeof WAVE_1_SPECIALISTS)[number]): TeamCatalogueEntry {
  return {
    key: entry.key,
    division: entry.division,
    nameAr: entry.nameAr,
    roleAr: entry.roleAr,
    ...(entry.aliasLatin ? { aliasLatin: entry.aliasLatin } : {}),
    markVariant: entry.markVariant,
    scope: entry.scope,
    requiredApps: [
      ...entry.requiredApps.map((id) => ({ id, name: specialistAppName(id) })),
      // A coding entry's plane needs the member's own GitHub App installation
      // (ADR-0219), drawn as one more required app (#2016).
      ...(entry.coding ? [{ id: TEAM_GITHUB_APP_ID, name: TEAM_GITHUB_APP_NAME }] : []),
    ],
  };
}

export function catalogueSpecialists(): readonly TeamCatalogueEntry[] {
  return [...WAVE_1_SPECIALISTS, ...WAVE_2_SPECIALISTS, ...WAVE_3_SPECIALISTS]
    .filter((entry) => !entry.retired)
    .map(entryOf);
}
