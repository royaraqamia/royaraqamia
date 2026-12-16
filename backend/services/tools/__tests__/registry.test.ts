import { describe, expect, it } from 'vitest';
import type { ZodTypeAny } from 'zod';

import {
  agentCapabilities,
  capabilityId,
  PRODUCTS,
  toolIsGrantable,
  TOOL_TIERS,
  type CapabilityOwner,
} from '@/backend/services/tools/registry';
import { mcpCapabilities, mcpCapabilityName } from '@/backend/services/tools/mcp-capabilities';
import {
  assertCapabilitySchemaParity,
  capabilityInputSchemaFor,
  dualDoorCapabilityIds,
} from '@/backend/services/tools/capability-inputs';
import { chatAgentTool } from '@/backend/services/chat/chat-agent-tools';
import { createMcpServer } from '@/backend/services/mcp/tools/registry';
import type { McpUserContext } from '@/backend/services/mcp/session';
import { CHAT_AGENT_TOOL_NAMES } from '@/shared/contracts/chat-agent-actions';

/**
 * The registry's own contract (ADR-0183, ADR-0180).
 *
 * These assertions are the reason the tier is a field rather than a comment: a
 * capability that loses its owner, its tier, or its place in the contract fails
 * here rather than quietly becoming automatic in a turn.
 */

const expectedPerOwner: Record<CapabilityOwner, number> = {
  news: 2,
  rates: 2,
  // The three content apps' reads (#1430).
  scan: 1,
  quran: 4,
  athkar: 2,
  // The five hands each product gained in #1431; #1432 completes HabitFlow
  // and SpendTrack. `record_expense` and `edit_expense` are the SpendTrack
  // create/update capabilities, so 10 tools cover 9 capability ids.
  linksnap: 5,
  habitflow: 8,
  spendtrack: 10,
  notes: 5,
  // #1433 completes Community, Account and Certificates on the turn.
  community: 12,
  account: 5,
  certificates: 3,
  consultations: 4,
  training: 3,
  'client-work': 2,
  // #1436: two reads of the store, a consent-starting connect and a reversible
  // disconnect at tier 2, and a typed-target revoke at tier 3. #1437 adds the
  // inbound clients' read and typed-target revoke from the apps sheet's tab.
  'mcp-store': 7,
  // #1435: member lookup and the report queue's read, plus its tier-2 decision.
  admin: 3,
  // ADR-0219: the seven assistant mechanisms plus the coding agent's five
  // control-plane hands. No execution primitive is in this count. #1445 adds
  // the reminder creator, which is the same assistant's time hand.
  assistant: 13,
};

describe('the assistant door', () => {
  const capabilities = agentCapabilities();

  it('declares every tool the contract names, once', () => {
    expect(capabilities.map((entry) => entry.agentName).sort()).toEqual(
      [...CHAT_AGENT_TOOL_NAMES].sort()
    );
    expect(new Set(capabilities.map((entry) => entry.id)).size).toBe(capabilities.length);
  });

  it('gives every capability an owner the product list knows', () => {
    const known = new Set<string>([...PRODUCTS, 'assistant']);
    for (const entry of capabilities) {
      expect(known.has(entry.owner)).toBe(true);
      expect(entry.id).toBe(
        capabilityId(entry.owner, entry.capabilityName ?? entry.agentName ?? '')
      );
    }
  });

  it('puts a read at tier 0 and a write above it', () => {
    for (const entry of capabilities) {
      expect(TOOL_TIERS).toContain(entry.tier);
      if (entry.kind === 'read') expect(entry.tier).toBe(0);
      else expect(entry.tier).toBeGreaterThan(0);
    }
  });

  it('keeps the per-product coverage the roadmap states', () => {
    const counts = Object.fromEntries(
      [...PRODUCTS, 'assistant'].map((owner) => [
        owner,
        capabilities.filter((entry) => entry.owner === owner).length,
      ])
    );

    expect(counts).toEqual(expectedPerOwner);
  });

  it('keeps the blast radius split the program was decided on', () => {
    const writes = capabilities.filter((entry) => entry.kind === 'write');
    expect(
      writes
        .filter((entry) => entry.tier === 1)
        .map((entry) => entry.agentName)
        .sort()
    ).toEqual([
      'change_display_name',
      'create_category',
      'create_habit',
      'create_link',
      'create_note',
      'create_post_draft',
      'create_reminder',
      'delete_post_comment',
      'edit_expense',
      'edit_post_comment',
      'edit_post_draft',
      'record_expense',
      'remember',
      'set_budget',
      'set_habit_reminder',
      'set_post_like',
      'toggle_log',
      'unpublish_post_draft',
      'update_habit',
      'update_link',
      'update_note',
      'update_profile',
    ]);
    // A third party can see it, or money moves: never grantable (ADR-0180).
    expect(
      writes
        .filter((entry) => entry.tier === 2)
        .map((entry) => entry.agentName)
        .sort()
    ).toEqual([
      'admin_decide_report',
      'apply_training',
      'approve_coding_step',
      'book_consultation',
      'connect_app',
      'create_post_comment',
      'disconnect_app',
      'publish_post_draft',
      'reject_coding_step',
      'start_coding_task',
      'submit_project_request',
    ]);
    // The tier-3 writes on the turn: a delete whose card names its target.
    expect(
      writes
        .filter((entry) => entry.tier === 3)
        .map((entry) => entry.agentName)
        .sort()
    ).toEqual([
      'cancel_consultation',
      'delete_expense',
      'delete_habit',
      'delete_link',
      'delete_note',
      'delete_post',
      'revoke_app',
      'revoke_inbound_client',
    ]);
  });

  it('keeps execution out of the chat registry and its approvals ungrantable (ADR-0219)', () => {
    const names = capabilities.map((entry) => entry.agentName ?? '');
    for (const forbidden of ['run_command', 'write_file', 'shell', 'execute_code', 'git_push']) {
      expect(names).not.toContain(forbidden);
    }

    const coding = capabilities.filter(
      (entry) =>
        entry.agentName === 'start_coding_task' ||
        entry.agentName?.startsWith('coding_task_') ||
        entry.agentName?.endsWith('coding_step')
    );
    expect(coding.map((entry) => entry.agentName).sort()).toEqual([
      'approve_coding_step',
      'coding_task_diff',
      'coding_task_status',
      'reject_coding_step',
      'start_coding_task',
    ]);
    for (const entry of coding) {
      if (entry.kind === 'write') {
        expect(entry.tier).toBe(2);
        expect(toolIsGrantable(entry.tier)).toBe(false);
      }
    }
  });

  it('makes an admin write a card that no grant can ever make automatic', () => {
    const adminWrites = capabilities.filter(
      (entry) => entry.owner === 'admin' && entry.kind === 'write'
    );

    expect(adminWrites.map((entry) => entry.agentName)).toEqual(['admin_decide_report']);
    for (const entry of adminWrites) {
      // Admin writes are tier 2 or 3 (ADR-0180, decision 10), so a row in
      // `agent_tool_grants` cannot honour one even when it names the tool: a
      // grant is consulted only for a tier-1 capability.
      expect(entry.tier).toBeGreaterThan(1);
      expect(toolIsGrantable(entry.tier)).toBe(false);
    }
  });

  it('keeps the store writes at card tiers no grant can make automatic', () => {
    const storeWrites = capabilities.filter(
      (entry) => entry.owner === 'mcp-store' && entry.kind === 'write'
    );

    expect(storeWrites.map((entry) => entry.agentName).sort()).toEqual([
      'connect_app',
      'disconnect_app',
      'revoke_app',
      'revoke_inbound_client',
    ]);
    for (const entry of storeWrites) expect(toolIsGrantable(entry.tier)).toBe(false);
  });

  it('gives the store no hand that creates a grant or changes a scope', () => {
    // #1437: the inbound tab is a read and a revoke, and nothing more. A tool
    // that minted a grant or edited a scope would make the card's typed target
    // meaningless, so the registry names exactly these seven and no others.
    const store = capabilities.filter((entry) => entry.owner === 'mcp-store');
    expect(store.map((entry) => entry.agentName).sort()).toEqual([
      'connect_app',
      'disconnect_app',
      'list_app_tools',
      'list_apps',
      'list_inbound_clients',
      'revoke_app',
      'revoke_inbound_client',
    ]);
    for (const entry of store) {
      expect(entry.agentName).not.toMatch(/grant|scope|permission/);
    }
  });

  it('gives the turn every HabitFlow and SpendTrack capability the MCP door declares', () => {
    const byId = new Map(capabilities.map((entry) => [entry.id, entry]));

    for (const declared of mcpCapabilities().filter(
      (entry) => entry.owner === 'habitflow' || entry.owner === 'spendtrack'
    )) {
      const onTurn = byId.get(declared.id);
      expect(onTurn).toBeDefined();
      expect(onTurn).toMatchObject({
        owner: declared.owner,
        kind: declared.kind,
        tier: declared.tier,
        mcpName: declared.mcpName,
      });
      // A write the turn can name is still a card when its tier is above 1.
      if (declared.tier === 3) expect(onTurn?.agentName).toMatch(/^delete_/);
      if (declared.tier === 1 && declared.kind === 'write') {
        expect(onTurn?.agentName).not.toMatch(/^delete_/);
      }
    }
  });

  it('gives the turn every Community, Account and Certificates read the MCP door declares', () => {
    const byId = new Map(capabilities.map((entry) => [entry.id, entry]));

    for (const declared of mcpCapabilities().filter(
      (entry) =>
        (entry.owner === 'community' ||
          entry.owner === 'account' ||
          entry.owner === 'certificates') &&
        entry.kind === 'read'
    )) {
      // The admin-only certificate list and get are reads on the MCP door but
      // are not member reads: #1433 adds list_mine, get and verify on the turn.
      if (declared.id === 'certificates.list') continue;
      const onTurn = byId.get(declared.id);
      expect(onTurn).toBeDefined();
      expect(onTurn).toMatchObject({
        owner: declared.owner,
        kind: declared.kind,
        tier: declared.tier,
        mcpName: declared.mcpName,
      });
    }
  });

  it('keeps engagement on both doors at the tier the decision assigned', () => {
    const byId = new Map(capabilities.map((entry) => [entry.id, entry]));
    const tiers: Record<string, number> = {
      'community.list_comments': 0,
      'community.set_like': 1,
      'community.edit_comment': 1,
      'community.delete_comment': 1,
      'community.create_comment': 2,
    };
    for (const [id, tier] of Object.entries(tiers)) {
      const onTurn = byId.get(id);
      expect(onTurn).toBeDefined();
      expect(onTurn?.tier).toBe(tier);
      expect(onTurn?.mcpName).toBe(mcpCapabilities().find((entry) => entry.id === id)?.mcpName);
    }
  });

  it('names the public MCP tool where a capability exists on both doors', () => {
    const byId = new Map(capabilities.map((entry) => [entry.id, entry]));

    for (const name of [
      'list_links',
      'get_analytics',
      'create_link',
      'update_link',
      'delete_link',
    ]) {
      expect(byId.get(`linksnap.${name}`)?.mcpName).toBe(`royaraqamia_linksnap_${name}`);
    }
    for (const name of ['list_notes', 'get_note', 'create_note', 'update_note', 'delete_note']) {
      expect(byId.get(`notes.${name}`)?.mcpName).toBeNull();
    }
  });

  it('marks the turn’s own mechanisms as the assistant’s, not a product’s', () => {
    const mechanisms = capabilities.filter((entry) => entry.owner === 'assistant');
    expect(mechanisms.map((entry) => entry.agentName).sort()).toEqual([
      'approve_coding_step',
      'coding_task_diff',
      'coding_task_status',
      'create_reminder',
      'find_app_tools',
      'get_screen_context',
      'list_specialists',
      'load_specialist',
      'read_url',
      'reject_coding_step',
      'render_visual',
      'search_web',
      'start_coding_task',
    ]);
  });
});

describe('the MCP door', () => {
  const anonymous: McpUserContext = {
    userId: null,
    email: null,
    isAdmin: false,
    scopes: [],
    clientId: null,
    tokenExpiresAt: null,
    supabase: {} as never,
  };

  /**
   * The SDK keeps its registrations on the instance and offers no list. Reading
   * it in a test is deliberate: it is the only way to prove the declaration
   * table and the server agree, and a private rename breaks this test loudly
   * rather than letting the table drift silently.
   */
  function registeredNames(): string[] {
    const server = createMcpServer(anonymous) as unknown as {
      _registeredTools: Record<string, unknown>;
    };
    return Object.keys(server._registeredTools).sort();
  }

  it('declares every tool the server registers, once', () => {
    const declared = mcpCapabilities()
      .map((entry) => entry.mcpName)
      .filter((name): name is string => typeof name === 'string')
      .sort();

    expect(declared).toEqual(registeredNames());
    expect(new Set(declared).size).toBe(declared.length);
  });

  it('gives every MCP tool a tier that matches its kind', () => {
    for (const entry of mcpCapabilities()) {
      expect(TOOL_TIERS).toContain(entry.tier);
      if (entry.kind === 'read') expect(entry.tier).toBe(0);
      else expect(entry.tier).toBeGreaterThan(0);
    }
  });
});

describe('the shared dual-door input contracts (#2574)', () => {
  const anonymous: McpUserContext = {
    userId: null,
    email: null,
    isAdmin: false,
    scopes: [],
    clientId: null,
    tokenExpiresAt: null,
    supabase: {} as never,
  };

  function registeredSchemas(): Record<string, ZodTypeAny> {
    const server = createMcpServer(anonymous) as unknown as {
      _registeredTools: Record<string, { inputSchema?: ZodTypeAny }>;
    };
    return Object.fromEntries(
      Object.entries(server._registeredTools).map(([name, tool]) => [name, tool.inputSchema!])
    );
  }

  it('defines one strict schema per dual-door id and both doors hold it', () => {
    expect(dualDoorCapabilityIds()).toHaveLength(34);
    expect(assertCapabilitySchemaParity(agentCapabilities(), mcpCapabilities())).toEqual([]);

    const registered = registeredSchemas();
    const actualMcp = mcpCapabilities()
      .filter((entry) => entry.mcpName)
      .map((entry) => ({ id: entry.id, schema: registered[entry.mcpName!] }));
    expect(assertCapabilitySchemaParity(agentCapabilities(), actualMcp)).toEqual([]);
  });

  it('answers the same accept/reject verdict on both doors for the drift probes', () => {
    const registered = registeredSchemas();
    const mcpSchema = (id: string) => registered[mcpCapabilityName(id)]!;
    const agentSchema = (name: string) => chatAgentTool(name)!.schema;

    const expenseAgent = agentSchema('record_expense');
    const expenseMcp = mcpSchema('spendtrack.create_expense');
    const baseAgentExpense = { amount: 5, category: 'قهوة' };
    const baseMcpExpense = { amount: 5, category_id: 'c1' };

    expect(expenseAgent.safeParse(baseAgentExpense).success).toBe(true);
    expect(expenseMcp.safeParse(baseMcpExpense).success).toBe(true);

    // amount above the product limit, description over 200 characters, a
    // currency that is not three characters: refused on both doors.
    expect(expenseAgent.safeParse({ ...baseAgentExpense, amount: 1_000_000_001 }).success).toBe(
      false
    );
    expect(expenseMcp.safeParse({ ...baseMcpExpense, amount: 1_000_000_001 }).success).toBe(false);
    expect(
      expenseAgent.safeParse({ ...baseAgentExpense, description: 'x'.repeat(201) }).success
    ).toBe(false);
    expect(expenseMcp.safeParse({ ...baseMcpExpense, description: 'x'.repeat(201) }).success).toBe(
      false
    );
    expect(expenseAgent.safeParse({ ...baseAgentExpense, currency: 'US' }).success).toBe(false);
    expect(expenseMcp.safeParse({ ...baseMcpExpense, currency: 'US' }).success).toBe(false);

    // Color is optional on both; the handler derives it from the name.
    expect(agentSchema('create_category').safeParse({ name: 'سفر' }).success).toBe(true);
    expect(mcpSchema('spendtrack.create_category').safeParse({ name: 'سفر' }).success).toBe(true);

    // A target is accepted on both; the habit service validates its pairing.
    expect(agentSchema('create_habit').safeParse({ name: 'قراءة', target: 5 }).success).toBe(true);
    expect(
      mcpSchema('habitflow.create_habit').safeParse({ name: 'قراءة', target: 5 }).success
    ).toBe(true);
  });

  it('resolves every shared id to one contract schema per door', () => {
    for (const id of dualDoorCapabilityIds()) {
      expect(capabilityInputSchemaFor(id, 'agent')).toBeDefined();
      expect(capabilityInputSchemaFor(id, 'mcp')).toBeDefined();
    }
  });
});
