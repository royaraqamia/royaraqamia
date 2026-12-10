import { TEAM_GITHUB_APP_ID } from '@/shared/contracts/team';

/**
 * The member's half of the roster (#2328, ADR-0234 decision 9).
 *
 * The catalogue is a static document now, so this read answers one question:
 * which of its app ids are connected for *this* member. It is per-member and
 * therefore `no-store`; it carries no catalogue bytes, so the answer stays the
 * same size however far the roster grows.
 *
 * A coding entry's plane needs the member's own GitHub App installation
 * (ADR-0219), which is not an MCP capability — it is reported as one more
 * connected id, so the card's requirement line and its connect door stay the
 * same ones every other app uses (#2016).
 */

export interface SpecialistConnectionsDeps {
  /** The member's live MCP grants, by client id and display name. */
  connectedApps(userId: string): Promise<{ clientId: string; clientName: string | null }[]>;
  /** The registry names of the member's live marketplace connections (#2018). */
  connectedRegistries?(userId: string): Promise<string[]>;
  /** Whether the member holds at least one GitHub App installation. */
  githubConnected(userId: string): Promise<boolean>;
}

export interface SpecialistConnectionsService {
  list(userId: string): Promise<string[]>;
}

export function createSpecialistConnections(
  deps: SpecialistConnectionsDeps
): SpecialistConnectionsService {
  return {
    async list(userId) {
      const [apps, githubConnected, registries] = await Promise.all([
        deps.connectedApps(userId),
        deps.githubConnected(userId).catch(() => false),
        (deps.connectedRegistries?.(userId) ?? Promise.resolve([])).catch(() => []),
      ]);

      return [
        ...new Set([
          ...apps.flatMap((app) =>
            [app.clientId, app.clientName].filter((id): id is string => !!id)
          ),
          ...registries,
          ...(githubConnected ? [TEAM_GITHUB_APP_ID] : []),
        ]),
      ].sort();
    },
  };
}
