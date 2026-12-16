import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/frontend/transport/http', () => ({
  request: mockRequest,
  ApiError: class ApiError extends Error {},
}));

import { getTeamSpecialists } from '@/frontend/api/chats';
import {
  loadTeamCatalogue,
  resetTeamCatalogueCache,
} from '@/frontend/state/specialist-catalogue-cache';
import type { TeamCatalogueDocument, TeamCatalogueManifest } from '@/shared/contracts/team';

/**
 * The roster's client read (#2328): one static document, one member answer.
 *
 * The document is read through the manifest and kept for the tab's lifetime, so
 * the hub → thread → back navigation the issue measured does not fetch it a
 * second time; the member's connections stay `no-store` and are merged on every
 * call, because they are the one part that can change between opens.
 */
const DOCUMENT: TeamCatalogueDocument = {
  version: 'abc123',
  specialists: [
    {
      key: 'dentist',
      division: 'healthcare',
      nameAr: 'طبيب أسنان',
      roleAr: 'يشرح الخيارات',
      markVariant: 3,
      scope: 'advises',
      requiredApps: [],
    },
    {
      key: 'accountant',
      division: 'finance',
      nameAr: 'محاسب',
      roleAr: 'يحلّل المصاريف',
      markVariant: 7,
      scope: 'acts',
      requiredApps: [
        { id: 'spendtrack', name: 'SpendTrack' },
        { id: 'github', name: 'GitHub' },
      ],
    },
  ],
};

const MANIFEST: TeamCatalogueManifest = {
  version: DOCUMENT.version,
  path: '/catalogue/specialists.abc123.json',
};

function answer(connectedApps: string[]) {
  mockRequest.mockImplementation((url: string) => {
    if (url === '/catalogue.json') return Promise.resolve(MANIFEST);
    if (url === MANIFEST.path) return Promise.resolve(DOCUMENT);
    return Promise.resolve({ success: true, connectedApps });
  });
}

beforeEach(() => {
  mockRequest.mockReset();
  resetTeamCatalogueCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadTeamCatalogue', () => {
  it('reads the pointer, then the immutable document', async () => {
    answer([]);

    await expect(loadTeamCatalogue()).resolves.toEqual(DOCUMENT);
    expect(mockRequest).toHaveBeenNthCalledWith(1, '/catalogue.json', { cache: 'no-cache' });
    expect(mockRequest).toHaveBeenNthCalledWith(2, MANIFEST.path, { cache: 'force-cache' });
  });

  it('answers a second call from memory, so a return to the hub costs nothing', async () => {
    answer([]);

    await loadTeamCatalogue();
    await loadTeamCatalogue();
    await loadTeamCatalogue();

    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  it('retries after a failure instead of caching the rejection', async () => {
    mockRequest.mockImplementation((url: string) => {
      if (url === '/catalogue.json') return Promise.reject(new Error('offline'));
      return Promise.resolve(DOCUMENT);
    });

    await expect(loadTeamCatalogue()).rejects.toThrow('offline');

    mockRequest.mockImplementation((url: string) =>
      Promise.resolve(url === '/catalogue.json' ? MANIFEST : DOCUMENT)
    );
    await expect(loadTeamCatalogue()).resolves.toEqual(DOCUMENT);
  });

  it('reads the bundled copy locally instead of a cross-origin static file', async () => {
    vi.stubGlobal('location', { origin: 'https://localhost' });
    const fetch = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url === '/catalogue.json' ? MANIFEST : DOCUMENT),
    }));
    vi.stubGlobal('fetch', fetch);

    await expect(loadTeamCatalogue()).resolves.toEqual(DOCUMENT);

    expect(mockRequest).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenNthCalledWith(1, '/catalogue.json', {
      cache: 'no-cache',
      credentials: 'same-origin',
    });
    expect(fetch).toHaveBeenNthCalledWith(2, MANIFEST.path, {
      cache: 'force-cache',
      credentials: 'same-origin',
    });
  });
});

describe('getTeamSpecialists', () => {
  it('merges the member’s connected ids into the catalogue', async () => {
    answer(['github']);

    const specialists = await getTeamSpecialists();

    expect(specialists).toHaveLength(2);
    expect(specialists[1]?.requiredApps).toEqual([
      { id: 'spendtrack', name: 'SpendTrack', connected: false },
      { id: 'github', name: 'GitHub', connected: true },
    ]);
    expect(mockRequest).toHaveBeenCalledWith('/api/chats/specialists', { cache: 'no-store' });
  });

  it('does not re-download the catalogue when the hub is opened again', async () => {
    answer([]);
    await getTeamSpecialists();

    answer(['spendtrack']);
    const second = await getTeamSpecialists();

    const catalogueReads = mockRequest.mock.calls.filter(
      ([url]) => url !== '/api/chats/specialists'
    );
    expect(catalogueReads).toHaveLength(2);
    expect(second[1]?.requiredApps[0]?.connected).toBe(true);
  });
});
