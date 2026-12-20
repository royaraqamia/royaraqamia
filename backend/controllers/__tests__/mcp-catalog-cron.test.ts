import { describe, expect, it, vi, beforeEach } from 'vitest';

const { sync, isCronAuthorized } = vi.hoisted(() => ({
  sync: vi.fn(),
  isCronAuthorized: vi.fn((_headers: Headers) => true),
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/backend/shared/cron-auth', () => ({
  isCronAuthorized: (headers: Headers) => isCronAuthorized(headers),
}));
vi.mock('@/backend/config/mcp', () => ({
  createDefaultMcpCatalogService: () => ({ sync }),
}));

import { authenticateMcpCatalogCron, syncMcpCatalog } from '@/backend/controllers/mcp-catalog';

function jsonBody(result: Awaited<ReturnType<typeof syncMcpCatalog>>): Record<string, unknown> {
  if ('redirect' in result) throw new Error('unexpected redirect');
  return result.body as Record<string, unknown>;
}

describe('authenticateMcpCatalogCron', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('accepts a valid cron credential', () => {
    isCronAuthorized.mockReturnValueOnce(true);

    expect(authenticateMcpCatalogCron(new Headers())).toEqual({
      userId: 'cron-mcp-catalog',
      userEmail: '',
    });
  });

  it('refuses an invalid cron credential without an identity', () => {
    isCronAuthorized.mockReturnValueOnce(false);

    expect(authenticateMcpCatalogCron(new Headers())).toBeNull();
  });
});

/** The workflow checks the status with `--fail-with-body`, so an error in the
 * result has to reach it as a failed response, not a 200 with a note. */
describe('the scheduled catalogue mirror', () => {
  it('fails the HTTP call when the sync reports an error', async () => {
    sync.mockResolvedValueOnce({
      mode: 'incremental',
      pages: 2,
      rows: 7,
      skipped: 0,
      deleted: 0,
      completed: false,
      error: 'the incremental sync window was truncated twice in a row after 7 rows at cursor p2',
    });

    const result = await syncMcpCatalog();

    expect(result.status).toBe(500);
    expect(jsonBody(result)).toMatchObject({
      success: false,
      error: expect.stringContaining('twice'),
    });
  });

  it('succeeds when the run closed its window', async () => {
    sync.mockResolvedValueOnce({
      mode: 'incremental',
      pages: 1,
      rows: 4,
      skipped: 0,
      deleted: 0,
      completed: true,
      error: null,
    });

    const result = await syncMcpCatalog();

    expect(result.status).toBe(200);
    expect(jsonBody(result)).toMatchObject({ success: true, completed: true });
  });
});
