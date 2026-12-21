import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const candidates = vi.fn(async () => ({
  candidates: [],
  coverage: { eligible: 0, published: 0, waiting: 0 },
}));
const claim = vi.fn(async () => ({
  candidates: [],
  coverage: { eligible: 0, published: 0, waiting: 0 },
}));
const recordProbe = vi.fn(async () => ({ settled: 0 }));
const metrics = vi.fn(async () => ({
  dueCount: 0,
  oldestEligibleAt: null,
  arrivalsPerDay: 0,
  drainedPerDay: 0,
  lastDrainedAt: null,
  storeVisible: 0,
  unverified: 0,
  trend: [],
}));
const act = vi.fn(async () => undefined);

vi.mock('@/backend/config/mcp', () => ({
  createDefaultMcpCatalogAgentService: () => ({ candidates, claim, recordProbe, metrics, act }),
}));

import { authenticateMcpCatalogAgent, runMcpCatalogAgent } from '../mcp-catalog-agent';

/**
 * The scoped door's credential and its verb allowlist. A missing token must
 * refuse rather than run: the job that cannot find one is supposed to fail, not
 * to report a successful run over nothing.
 */

const TOKEN = 'agent-token';
const headers = (value?: string) =>
  new Headers(value === undefined ? {} : { authorization: `Bearer ${value}` });

describe('the catalogue agent door', () => {
  beforeEach(() => {
    process.env.MCP_CATALOG_AGENT_TOKEN = TOKEN;
    candidates.mockClear();
    claim.mockClear();
    recordProbe.mockClear();
    metrics.mockClear();
    act.mockClear();
  });

  afterEach(() => {
    delete process.env.MCP_CATALOG_AGENT_TOKEN;
  });

  it('refuses a request with no credential, and with the wrong one', () => {
    const missing = authenticateMcpCatalogAgent(headers());
    const wrong = authenticateMcpCatalogAgent(headers('not-it'));

    expect(missing).toBeNull();
    expect(wrong).toBeNull();
    expect(candidates).not.toHaveBeenCalled();
  });

  it('refuses every request when the token is not configured', () => {
    delete process.env.MCP_CATALOG_AGENT_TOKEN;

    const identity = authenticateMcpCatalogAgent(headers(TOKEN));

    expect(identity).toBeNull();
  });

  it('accepts the right bearer', () => {
    expect(authenticateMcpCatalogAgent(headers(TOKEN))).toEqual({
      userId: 'mcp-catalog-agent',
      userEmail: '',
    });
  });

  it('hands out candidates to the right bearer', async () => {
    const result = await runMcpCatalogAgent({ action: 'list', limit: 3 });

    expect(result).toMatchObject({ status: 200 });
    expect(candidates).toHaveBeenCalledWith(3);
  });

  it('hands out a claimed probe batch and its lease', async () => {
    const result = await runMcpCatalogAgent({ action: 'claim', limit: 1000 });

    expect(result).toMatchObject({ status: 200 });
    expect(claim).toHaveBeenCalledWith(1000, 900);
  });

  it('reports a probe page and reads queue metrics', async () => {
    const result = await runMcpCatalogAgent({
      action: 'report',
      results: [
        {
          registryName: 'com.github/mcp',
          leaseToken: 'lease-1',
          state: 'waiting',
          connectable: false,
          skipReason: 'check_failed',
        },
      ],
    });
    expect(result).toMatchObject({ status: 200 });
    expect(recordProbe).toHaveBeenCalledWith([
      expect.objectContaining({ registryName: 'com.github/mcp', state: 'waiting' }),
    ]);

    const metricsResult = await runMcpCatalogAgent({ action: 'metrics' });
    expect(metricsResult).toMatchObject({ status: 200 });
    expect(metrics).toHaveBeenCalled();
  });

  it('refuses a probe batch larger than the queue ceiling', async () => {
    const result = await runMcpCatalogAgent({ action: 'claim', limit: 2001 });

    expect(result).toMatchObject({ status: 400 });
    expect(claim).not.toHaveBeenCalled();
  });

  it('refuses a verb the capability does not have', async () => {
    const result = await runMcpCatalogAgent({
      action: 'block',
      registryName: 'com.github/mcp',
    });

    expect(result).toMatchObject({ status: 400 });
    expect(act).not.toHaveBeenCalled();
  });

  it('applies an allowed act', async () => {
    const result = await runMcpCatalogAgent({
      action: 'skip',
      registryName: 'com.github/mcp',
      reason: 'no_mark',
    });

    expect(result).toMatchObject({ status: 200 });
    expect(act).toHaveBeenCalledWith({
      action: 'skip',
      registryName: 'com.github/mcp',
      reason: 'no_mark',
      detail: null,
    });
  });

  it('answers invalid_body when the body never parsed', async () => {
    const result = await runMcpCatalogAgent(null);

    expect(result).toMatchObject({ status: 400 });
    expect(act).not.toHaveBeenCalled();
  });
});
