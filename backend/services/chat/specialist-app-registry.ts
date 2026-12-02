import rawRegistry from '@/shared/contracts/specialist-app-registry.json';

/**
 * The registry-name half of wave 3 (#2018).
 *
 * A platform-bound specialist may be offered only when its requirement can be
 * named as a server in `mcp_catalog_servers`, the mirror of the official MCP
 * registry (ADR-0155). The names are reviewed here, next to the code that
 * consumes them, rather than discovered from the roster at request time: a
 * member's card must not advertise a server the product has not measured.
 *
 * The same file is read by `scripts/roster-classification.mjs` when it generates
 * the classification and the not-offered list, so the check and the catalogue
 * cannot drift apart.
 */

export interface SpecialistAppRow {
  platform: string;
  registryName: string;
  title: string;
}

export const SPECIALIST_APP_REGISTRY: readonly SpecialistAppRow[] = rawRegistry.apps;

/** The registry names, as a set, for the catalogue's contract test. */
export const SPECIALIST_REGISTRY_NAMES: ReadonlySet<string> = new Set(
  SPECIALIST_APP_REGISTRY.map((app) => app.registryName)
);

/** The platforms a wave-3 entry may name, for the classification's generator. */
export const SPECIALIST_APP_PLATFORMS: ReadonlySet<string> = new Set(
  SPECIALIST_APP_REGISTRY.map((app) => app.platform)
);

const byPlatform = new Map(SPECIALIST_APP_REGISTRY.map((app) => [app.platform, app]));
const byRegistry = new Map(SPECIALIST_APP_REGISTRY.map((app) => [app.registryName, app]));

/** The registry name the first mapped platform of a skill requires, if any. */
export function specialistAppForPlatforms(platforms: readonly string[]): string | null {
  for (const platform of platforms) {
    const app = byPlatform.get(platform);
    if (app) return app.registryName;
  }
  return null;
}

/** Whether a catalogue entry's `requires.app` names a mirrored server. */
export function isSpecialistRegistryName(name: string): boolean {
  return SPECIALIST_REGISTRY_NAMES.has(name);
}

/** The public name a card draws for a required registry name. */
export function specialistAppName(registryName: string): string {
  return byRegistry.get(registryName)?.title ?? registryName;
}
