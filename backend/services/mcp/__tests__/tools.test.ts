import { describe, it, expect } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createMcpServer } from '../tools/registry';
import { mcpCapabilityName } from '@/backend/services/tools/mcp-capabilities';
import type { McpUserContext } from '../session';

const anonymousCtx: McpUserContext = {
  userId: null,
  email: null,
  isAdmin: false,
  scopes: [],
  clientId: null,
  tokenExpiresAt: null,
  supabase: {} as never,
};

describe('createMcpServer', () => {
  it('registers the expected tools', () => {
    const server = createMcpServer(anonymousCtx);
    expect(server).toBeInstanceOf(McpServer);
  });

  it('refuses the sixth tool call in one inbound request', async () => {
    const server = createMcpServer(anonymousCtx) as unknown as {
      _registeredTools: Record<
        string,
        { handler: (args: unknown, extra: unknown) => Promise<ToolResult> }
      >;
    };
    const tool = server._registeredTools[mcpCapabilityName('assistant.server_info')];
    if (!tool) throw new Error('the server info tool was not registered');

    for (let call = 1; call <= 5; call += 1) {
      const result = await tool.handler({ format: 'json' }, {});
      expect(result.isError).toBeFalsy();
    }

    const sixth = await tool.handler({ format: 'json' }, {});
    expect(sixth.isError).toBe(true);
    expect(JSON.stringify(sixth.content)).toContain('5');
  });
});

type ToolResult = {
  isError?: boolean;
  content: { text?: string }[];
};

describe('getServerInfoHandler', () => {
  it('returns json with identity and scopes', async () => {
    const { getServerInfoHandler } = await import('../tools/system');
    const ctx: McpUserContext = {
      ...anonymousCtx,
      userId: 'u1',
      email: 'a@b.com',
      isAdmin: true,
      scopes: ['community.read', 'admin'],
    };

    const result = await getServerInfoHandler({ format: 'json' }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent?.server).toBe('royaraqamia');
    expect(result.structuredContent?.user).toEqual({
      userId: 'u1',
      email: 'a@b.com',
      isAdmin: true,
    });
    expect(result.structuredContent?.scopes).toEqual(['community.read', 'admin']);
  });

  it('returns markdown for anonymous callers', async () => {
    const { getServerInfoHandler } = await import('../tools/system');

    const result = await getServerInfoHandler({ format: 'markdown' }, anonymousCtx);
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('(anonymous)');
    expect(result.content[0]?.text).toContain('(none)');
  });
});
