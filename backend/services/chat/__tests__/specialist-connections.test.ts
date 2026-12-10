import { describe, expect, it, vi } from 'vitest';

import { createSpecialistConnections } from '../specialist-connections';

/**
 * The hub's member half (#2328).
 *
 * The catalogue is a static document now, so the only thing this read answers
 * is which of its registry ids the member holds. The cases below pin the union
 * the card tests (`connected.has(app.id)`), the GitHub installation as one more
 * id (#2016), the two doors and no others, and the rule that a failed hint
 * never fails the page.
 */

describe('the roster connections read', () => {
  it('unions the marketplace connections and the GitHub installation', async () => {
    const service = createSpecialistConnections({
      connectedRegistries: async () => ['com.example.server', 'com.supabase/mcp'],
      githubConnected: async () => true,
    });

    await expect(service.list('member-1')).resolves.toEqual([
      'com.example.server',
      'com.supabase/mcp',
      'github',
    ]);
  });

  it('reports no id as connected for a member with nothing connected', async () => {
    const service = createSpecialistConnections({
      connectedRegistries: async () => [],
      githubConnected: async () => false,
    });

    await expect(service.list('member-1')).resolves.toEqual([]);
  });

  it('keeps the roster drawable when the GitHub read fails', async () => {
    const service = createSpecialistConnections({
      connectedRegistries: async () => ['com.supabase/mcp'],
      githubConnected: async () => {
        throw new Error('coding repository unavailable');
      },
    });

    await expect(service.list('member-1')).resolves.toEqual(['com.supabase/mcp']);
  });

  it('keeps the roster drawable when the registry read fails', async () => {
    const service = createSpecialistConnections({
      connectedRegistries: async () => {
        throw new Error('mcp connections unavailable');
      },
      githubConnected: async () => true,
    });

    await expect(service.list('member-1')).resolves.toEqual(['github']);
  });

  it('reads both member sources once per open, and nothing else', async () => {
    const connectedRegistries = vi.fn(async () => []);
    const githubConnected = vi.fn(async () => false);
    const service = createSpecialistConnections({ connectedRegistries, githubConnected });

    await service.list('member-1');

    expect(connectedRegistries).toHaveBeenCalledTimes(1);
    expect(githubConnected).toHaveBeenCalledTimes(1);
  });
});
