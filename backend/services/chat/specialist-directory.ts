import { agentCapabilities } from '@/backend/services/tools/registry';
import {
  TEAM_GITHUB_APP_ID,
  TEAM_GITHUB_APP_NAME,
  type TeamDirectory,
  type TeamSpecialist,
} from '@/shared/contracts/team';

import { specialistAppName } from './specialist-app-registry';
import { pickerSpecialists, type Specialist } from './specialist-catalogue';

/**
 * The hub's roster read (ADR-0234 decision 9, #2012).
 *
 * The turn reads the code catalogue directly; the hub may not, because a card
 * must say whether the apps an entry needs are connected for *this* member, and
 * that answer is per-member and `no-store`. The projection keeps the catalogue
 * fields public, resolves each required app's name through the capability
 * registry, and never stores a second copy of any of it.
 *
 * A coding entry's plane needs the member's own GitHub App installation
 * (ADR-0219), which is not an MCP capability: it is drawn as one more required
 * app, so the card's requirement line and its connect door are the same ones
 * every other app uses (#2016).
 */

export interface SpecialistDirectoryDeps {
  /** The catalogue, already filtered to what the picker draws. */
  specialists?: readonly Specialist[];
  /** The member's live MCP grants, by client id and display name. */
  connectedApps(userId: string): Promise<{ clientId: string; clientName: string | null }[]>;
  /** The registry names of the member's live marketplace connections (#2018). */
  connectedRegistries?(userId: string): Promise<string[]>;
  /** Whether the member holds at least one GitHub App installation. */
  githubConnected(userId: string): Promise<boolean>;
  /** The plan's live assistant-thread cap, from `plan_limits`. */
  liveLimit(userId: string): Promise<number>;
  /** The registry's capability rows; injectable for the contract test. */
  capabilities?: () => { id: string; mcpName: string | null }[];
}

export interface SpecialistDirectoryService {
  list(userId: string): Promise<TeamDirectory>;
}

export function createSpecialistDirectory(
  deps: SpecialistDirectoryDeps
): SpecialistDirectoryService {
  return {
    async list(userId) {
      const [apps, liveLimit, githubConnected, registries] = await Promise.all([
        deps.connectedApps(userId),
        deps.liveLimit(userId),
        deps.githubConnected(userId).catch(() => false),
        (deps.connectedRegistries?.(userId) ?? Promise.resolve([])).catch(() => []),
      ]);

      const connected = new Set([
        ...apps.flatMap((app) => [app.clientId, app.clientName].filter((id): id is string => !!id)),
        ...registries,
      ]);
      const capabilityNames = new Map(
        (deps.capabilities?.() ?? agentCapabilities()).map((capability) => [
          capability.id,
          capability.mcpName,
        ])
      );

      const specialists: TeamSpecialist[] = (deps.specialists ?? pickerSpecialists()).map(
        (entry) => {
          const requiredApps = entry.requiredApps.map((id) => {
            const mcpName = capabilityNames.get(id) ?? null;
            return {
              id,
              // The member reads the app's name, not a registry key or a
              // capability id. An unknown row still draws: the id is the
              // fallback, as it was before wave 3.
              name: mcpName ?? specialistAppName(id),
              connected: connected.has(id) || (mcpName !== null && connected.has(mcpName)),
            };
          });
          if (entry.coding) {
            requiredApps.push({
              id: TEAM_GITHUB_APP_ID,
              name: TEAM_GITHUB_APP_NAME,
              connected: githubConnected,
            });
          }

          return {
            key: entry.key,
            division: entry.division,
            nameAr: entry.nameAr,
            roleAr: entry.roleAr,
            ...(entry.aliasLatin ? { aliasLatin: entry.aliasLatin } : {}),
            markVariant: entry.markVariant,
            scope: entry.scope,
            suggestedAsks: [...entry.suggestedAsks],
            requiredApps,
          };
        }
      );

      return { specialists, liveLimit };
    },
  };
}
