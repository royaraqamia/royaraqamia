import type { ZodTypeAny } from 'zod';

import { chatAgentToolDeclarations } from '@/backend/services/chat/chat-agent-tools';
import { mcpCapabilities } from '@/backend/services/tools/mcp-capabilities';

/**
 * The capability registry (ADR-0183).
 *
 * A capability is one thing a product can do on a member's behalf, declared
 * once with the blast radius that decides what happens to a call (ADR-0180).
 * Both doors read it. `mcpName` is filled from the MCP table when the same
 * operation exists there, so a row that reads `Turn + MCP` names the one public
 * MCP tool the second door registered (issue #1431).
 *
 * `owner` is the coverage axis, not a module path: the nine apps from the apps
 * sheet, then the surfaces a member reaches from the account and chat shell,
 * and `assistant` for a mechanism that is not a product operation at all — the
 * app-tool search and the specialist roster.
 */

export const TOOL_TIERS = [0, 1, 2, 3] as const;

/**
 * What happens to a call, from the member's point of view (ADR-0180).
 *
 * 0 runs inside the turn. 1 may run inside the turn once the member grants that
 * tool, and is a card until then. 2 is always a card: a third party can see it
 * or money moves. 3 is a card, and the confirm names the target.
 */
export type ToolTier = (typeof TOOL_TIERS)[number];

export const PRODUCTS = [
  'news',
  'rates',
  'scan',
  'quran',
  'athkar',
  'linksnap',
  'habitflow',
  'spendtrack',
  'notes',
  'community',
  'account',
  'certificates',
  'consultations',
  'training',
  'client-work',
  // The apps sheet's store and its inbound clients (#1436, #1437). They own no
  // product row of their own; the tools manage connections, not content.
  'mcp-store',
  'admin',
] as const;

export type ProductKey = (typeof PRODUCTS)[number];

/** A product, or the assistant itself for a mechanism that belongs to no product. */
export type CapabilityOwner = ProductKey | 'assistant';

export interface Capability {
  /** `<owner>.<short name>`: stable across a rename of either door. */
  id: string;
  owner: CapabilityOwner;
  kind: 'read' | 'write';
  tier: ToolTier;
  /** The name the assistant's turn calls it by, when the turn can call it. */
  agentName: string | null;
  /**
   * The short name in the capability id, when the two doors froze different
   * names: `record_expense` is `spendtrack.create_expense` at the registry,
   * because the MCP public name cannot move (ADR-0183, decision 4).
   */
  capabilityName?: string;
  /** The MCP server's public name, when that door declares it. */
  mcpName: string | null;
  /**
   * The strict input schema this capability's door validates (ADR-0183
   * decision 1). A dual-door capability's two doors read the same contract
   * from `capability-inputs.ts`; `check:tools` compares them.
   */
  schema?: ZodTypeAny;
}

export function capabilityId(owner: CapabilityOwner, name: string): string {
  return `${owner}.${name}`;
}

/**
 * Whether a tool grant may ever make a capability run without its card.
 *
 * The answer is tier 1 and nothing else (ADR-0180, decisions 1 and 4): an admin
 * write is tier 2 or 3, so no row in `agent_tool_grants` can honour it, whatever
 * the row says (decision 10). The grants executor (#1438) reads this predicate
 * rather than repeating the comparison.
 */
export function toolIsGrantable(tier: ToolTier): boolean {
  return tier === 1;
}

/**
 * Every capability the assistant's door declares, in registry order.
 *
 * It is derived from the tool entries rather than kept beside them, so a tool
 * cannot exist without a tier and a product, and the coverage report cannot
 * disagree with what the turn can actually call.
 */
export function agentCapabilities(): Capability[] {
  const mcpNames = new Map(
    mcpCapabilities()
      .filter((entry): entry is Capability & { mcpName: string } => entry.mcpName !== null)
      .map((entry) => [entry.id, entry.mcpName])
  );

  return chatAgentToolDeclarations().map((tool) => {
    const capabilityName = tool.capabilityName ?? tool.name;
    const id = capabilityId(tool.product, capabilityName);
    return {
      id,
      owner: tool.product,
      kind: tool.kind,
      tier: tool.tier,
      agentName: tool.name,
      ...(tool.capabilityName ? { capabilityName } : {}),
      mcpName: mcpNames.get(id) ?? null,
      schema: tool.schema,
    };
  });
}
