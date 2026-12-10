import { describe, expect, it, vi } from 'vitest';

import { createSpecialistConnections } from '../specialist-connections';

/**
 * The hub's member half (#2328).
 *
 * The catalogue is a static document now, so the only thing this read answers
 * is which app ids the member holds. The cases below pin the union the card
 * tests (`connected.has(app.id)`), the GitHub installation as one more id
 * (#2016), and the rule that a failed hint never fails the page.
 */

describe('the roster connections read', () => {
  it('unions the MCP grants, the marketplace names and the GitHub installation', async () => {
    const service = createSpecialistConnections({
      connectedApps: async () => [
        { clientId: 'notes', clientName: 'notes' },
        { clientId: 'quran', clientName: null },
      ],
      connectedRegistries: async () => ['com.example.server'],
      githubConnected: async () => true,
    });

    await expect(service.list('member-1')).resolves.toEqual([
      'com.example.server',
      'github',
      'notes',
      'quran',
    ]);
  });

  it('reports no id as connected for a member with nothing connected', async () => {
    const service = createSpecialistConnections({
      connectedApps: async () => [],
      connectedRegistries: async () => [],
      githubConnected: async () => false,
    });

    await expect(service.list('member-1')).resolves.toEqual([]);
  });

  it('keeps the roster drawable when the GitHub read fails', async () => {
    const service = createSpecialistConnections({
      connectedApps: async () => [{ clientId: 'notes', clientName: null }],
      githubConnected: async () => {
        throw new Error('coding repository unavailable');
      },
    });

    await expect(service.list('member-1')).resolves.toEqual(['notes']);
  });

  it('keeps the roster drawable when the registry read fails', async () => {
    const service = createSpecialistConnections({
      connectedApps: async () => [{ clientId: 'notes', clientName: null }],
      connectedRegistries: async () => {
        throw new Error('mcp connections unavailable');
      },
      githubConnected: async () => false,
    });

    await expect(service.list('member-1')).resolves.toEqual(['notes']);
  });

  it('reads each member source once per open', async () => {
    const connectedApps = vi.fn(async () => []);
    const connectedRegistries = vi.fn(async () => []);
    const githubConnected = vi.fn(async () => false);
    const service = createSpecialistConnections({
      connectedApps,
      connectedRegistries,
      githubConnected,
    });

    await service.list('member-1');

    expect(connectedApps).toHaveBeenCalledTimes(1);
    expect(connectedRegistries).toHaveBeenCalledTimes(1);
    expect(githubConnected).toHaveBeenCalledTimes(1);
  });
});
