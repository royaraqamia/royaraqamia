import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/backend/models/database.types';
import { createNotesRepository } from '@/backend/repositories/notes';
import { RepositoryError } from '@/backend/shared/repository-error';

const { loggerError, captureException } = vi.hoisted(() => ({
  loggerError: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('@/backend/shared/logger', () => ({
  logger: { error: loggerError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@sentry/nextjs', () => ({ captureException }));

interface Result {
  data: unknown;
  error: unknown;
}

function makeClient(result: Result) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    gt: () => builder,
    then<TResult1 = Result, TResult2 = never>(
      onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve(result).then(onfulfilled, onrejected);
    },
  };
  const client = { from: () => builder } as unknown as SupabaseClient<Database>;
  return client;
}

describe('getSyncSnapshot', () => {
  it('fails the pull when the page query fails instead of returning an empty snapshot', async () => {
    const dbError = { message: 'db down', code: 'PGRST500' };
    const repo = createNotesRepository(makeClient({ data: null, error: dbError }));

    await expect(repo.getSyncSnapshot('u-1')).rejects.toBeInstanceOf(RepositoryError);
    await expect(repo.getSyncSnapshot('u-1')).rejects.toMatchObject({
      operation: 'getSyncSnapshot',
    });
  });

  it('keeps the cursor it started from on an empty page', async () => {
    const repo = createNotesRepository(makeClient({ data: [], error: null }));

    await expect(repo.getSyncSnapshot('u-1', '2026-10-01T00:00:00.000Z')).resolves.toEqual({
      notes: [],
      cursor: '2026-10-01T00:00:00.000Z',
    });
  });
});
