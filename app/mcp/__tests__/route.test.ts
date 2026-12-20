import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * `GET /mcp` must never open the transport again.
 *
 * Holding the stateless SSE stream open cost 2,779 sixty-second timeouts in
 * seven days (see `app/mcp/route.ts`), which was the largest consumer of Fluid
 * Active CPU on this project. The heavy modules below are mocked so the test
 * asserts the handler contract without booting the MCP registry.
 */
vi.mock('@/backend/services/mcp/tools/registry', () => ({ createMcpServer: vi.fn() }));
vi.mock('@/backend/middleware/mcp-auth', () => ({ authenticateMcpRequest: vi.fn() }));
vi.mock('@/backend/config/rate-limiter', () => ({
  mcpDataPlaneRateLimitPolicy: () => ({}),
  checkRateLimit: vi.fn(),
  getRateLimitDecision: vi.fn(),
}));
vi.mock('@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js', () => ({
  WebStandardStreamableHTTPServerTransport: class {},
}));

import { GET } from '@/app/mcp/route';

const req = () => new NextRequest('http://localhost/mcp');

describe('GET /mcp', () => {
  it('answers 405 instead of opening a stream that no one can complete', async () => {
    const response = await GET(req(), undefined);

    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST, DELETE, OPTIONS');
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=3600');
  });

  it('keeps CORS readable for browser-based MCP clients', async () => {
    const response = await GET(req(), undefined);

    expect(response.headers.get('Access-Control-Allow-Origin')).toBeTruthy();
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('does no I/O at all — no rate limit call, no auth, no transport', async () => {
    const { checkRateLimit } = await import('@/backend/config/rate-limiter');
    const { authenticateMcpRequest } = await import('@/backend/middleware/mcp-auth');

    await GET(req(), undefined);

    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(authenticateMcpRequest).not.toHaveBeenCalled();
  });
});
