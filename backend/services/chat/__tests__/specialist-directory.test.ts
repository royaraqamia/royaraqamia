import { describe, expect, it } from 'vitest';

import { createSpecialistDirectory } from '../specialist-directory';
import type { Specialist } from '../specialist-catalogue';

function entry(overrides: Partial<Specialist> = {}): Specialist {
  return {
    key: 'accountant',
    division: 'finance',
    nameAr: 'محاسب',
    roleAr: 'يسجّل ويحلّل مصاريف العضو',
    markVariant: 7,
    body: 'body',
    scope: 'acts',
    tools: ['spendtrack.create_expense'],
    products: ['spendtrack'],
    requiredApps: ['spendtrack.create_expense'],
    suggestedAsks: ['راجع مصاريفي'],
    evalSlice: ['accountant'],
    retired: false,
    ...overrides,
  };
}

function directoryOf(
  connected: { clientId: string; clientName: string | null }[],
  specialists: Specialist[] = [entry()],
  githubConnected = false
) {
  return createSpecialistDirectory({
    specialists,
    connectedApps: async () => connected,
    githubConnected: async () => githubConnected,
    liveLimit: async () => 200,
    capabilities: () => [{ id: 'spendtrack.create_expense', mcpName: 'spendtrack_record_expense' }],
  });
}

describe('the hub’s roster projection (#2012)', () => {
  it('names a required app and marks it connected when the member holds it', async () => {
    const { specialists } = await directoryOf([
      { clientId: 'c-1', clientName: 'spendtrack_record_expense' },
    ]).list('u-1');

    expect(specialists[0]?.requiredApps).toEqual([
      {
        id: 'spendtrack.create_expense',
        name: 'spendtrack_record_expense',
        connected: true,
      },
    ]);
  });

  it('leaves a required app unconnected when no grant matches it', async () => {
    const { specialists } = await directoryOf([{ clientId: 'c-9', clientName: 'other' }]).list(
      'u-1'
    );

    expect(specialists[0]?.requiredApps[0]?.connected).toBe(false);
  });

  it('carries the plan’s live cap and the public fields only', async () => {
    const result = await directoryOf([]).list('u-1');

    expect(result.liveLimit).toBe(200);
    expect(result.specialists[0]).toEqual({
      key: 'accountant',
      division: 'finance',
      nameAr: 'محاسب',
      roleAr: 'يسجّل ويحلّل مصاريف العضو',
      markVariant: 7,
      scope: 'acts',
      requiredApps: [
        {
          id: 'spendtrack.create_expense',
          name: 'spendtrack_record_expense',
          connected: false,
        },
      ],
      suggestedAsks: ['راجع مصاريفي'],
    });
    expect(result.specialists[0]).not.toHaveProperty('body');
    expect(result.specialists[0]).not.toHaveProperty('tools');
  });

  it('projects a Latin alias for the hub’s search (#2015)', async () => {
    const historian = entry({
      key: 'academic-historian',
      aliasLatin: 'academic historian',
      scope: 'advises',
      tools: [],
      products: [],
      requiredApps: [],
    });
    const result = await directoryOf([], [historian]).list('u-1');

    expect(result.specialists[0]?.aliasLatin).toBe('academic historian');
  });

  it('draws a coding entry’s GitHub installation as a required app (#2016)', async () => {
    const developer = entry({
      key: 'web-developer',
      nameAr: 'مطور ويب',
      scope: 'acts',
      tools: [],
      coding: true,
      requiredApps: [],
    });

    const missing = await directoryOf([], [developer], false).list('u-1');
    expect(missing.specialists[0]?.requiredApps).toEqual([
      { id: 'github', name: 'GitHub', connected: false },
    ]);

    const connected = await directoryOf([], [developer], true).list('u-1');
    expect(connected.specialists[0]?.requiredApps).toEqual([
      { id: 'github', name: 'GitHub', connected: true },
    ]);
  });
});
