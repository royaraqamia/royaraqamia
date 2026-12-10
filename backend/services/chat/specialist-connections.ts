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
 *
 * There are exactly two sources, because there are exactly two doors a card
 * can send a member through: the marketplace's connections (`/mcp/apps`) and
 * the coding plane's installation (`/coding`). An OAuth client grant is the
 * other direction — an external client using *our* tools — and its client name
 * is whatever that client registered, so it answers a different question and
 * could mark an app connected by naming itself after one. It is not read here.
 */

export interface SpecialistConnectionsDeps {
  /** The registry names of the member's live marketplace connections (#2018). */
  connectedRegistries(userId: string): Promise<string[]>;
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
      const [registries, githubConnected] = await Promise.all([
        deps.connectedRegistries(userId).catch(() => []),
        deps.githubConnected(userId).catch(() => false),
      ]);

      return [...new Set([...registries, ...(githubConnected ? [TEAM_GITHUB_APP_ID] : [])])].sort();
    },
  };
}
