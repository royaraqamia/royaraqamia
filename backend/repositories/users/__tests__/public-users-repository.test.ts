import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { createPublicUsersRepository } from '@/backend/repositories/users/public-users-repository';
import type { MemberProfile, PublicUser } from '@/shared/contracts/users';
import { RepositoryError } from '@/backend/shared/repository-error';

const { loggerError, captureException } = vi.hoisted(() => ({
  loggerError: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('@/backend/shared/logger', () => ({
  logger: { error: loggerError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@sentry/nextjs', () => ({ captureException }));

const DB_ERROR = { message: 'db down', code: 'PGRST500' };
const NO_ROWS = { message: 'no rows', code: 'PGRST116' };

function createClient(options: {
  list?: PublicUser[];
  single?: PublicUser | null;
  count?: number;
  error?: unknown;
}) {
  const orFilters: string[] = [];
  const eqFilters: Array<[string, unknown]> = [];
  const inFilters: Array<[string, unknown]> = [];
  const builder = {
    select: vi.fn(() => builder),
    or: vi.fn((filter: string) => {
      orFilters.push(filter);
      return builder;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      eqFilters.push([column, value]);
      return builder;
    }),
    in: vi.fn((column: string, value: unknown) => {
      inFilters.push([column, value]);
      return builder;
    }),
    order: vi.fn(() => builder),
    gt: vi.fn(() => builder),
    limit: vi.fn(async () => ({
      data: options.error ? null : (options.list ?? []),
      error: options.error ?? null,
    })),
    maybeSingle: vi.fn(async () => ({
      data: options.error ? null : (options.single ?? null),
      error: options.error ?? null,
    })),
    // `count()` awaits the builder directly (head: true, no terminal call).
    then: (resolve: (value: unknown) => unknown) =>
      resolve({
        data: options.error ? null : (options.list ?? []),
        error: options.error ?? null,
        count: options.error ? null : (options.count ?? 0),
      }),
  };
  const supabase = { from: vi.fn(() => builder) };
  return { supabase, builder, orFilters, eqFilters, inFilters };
}

const member: PublicUser = {
  id: 'u-1',
  username: 'ahmad',
  name: 'أحمد',
  avatar_url: null,
  bio: null,
  verified: true,
};

describe('createPublicUsersRepository', () => {
  it('lists the newest members with the public projection', async () => {
    const { supabase, eqFilters } = createClient({ list: [member] });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const result = await repo.list(8);

    expect(result).toEqual([member]);
    expect(supabase.from).toHaveBeenCalledWith('users');
    expect(eqFilters).toContainEqual(['verified', true]);
  });

  it('never lists a hidden member (ADR-0127)', async () => {
    const { supabase, eqFilters } = createClient({ list: [member] });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    await repo.list(8);

    expect(eqFilters).toContainEqual(['is_hidden', false]);
  });

  it('returns the exact roster total, independent of the page size', async () => {
    const { supabase, eqFilters } = createClient({ list: [member], count: 11 });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const total = await repo.count();

    expect(total).toBe(11);
    expect(eqFilters).toContainEqual(['is_hidden', false]);
  });

  it('lists every visible verified handle for the sitemap, not just the roster page', async () => {
    const { supabase, eqFilters } = createClient({ list: [member] });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const handles = await repo.listVerifiedHandles(50_000);

    expect(handles).toEqual(['ahmad']);
    expect(eqFilters).toContainEqual(['verified', true]);
    expect(eqFilters).toContainEqual(['is_hidden', false]);
  });

  it('sanitizes the search term before it reaches the or() filter', async () => {
    const { supabase, orFilters, eqFilters } = createClient({ list: [member] });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    await repo.search('ahmad,admin(test)', 5);

    expect(orFilters).toContain('name.ilike.%ahmad admin test%,username.ilike.%ahmad admin test%');
    expect(eqFilters).toContainEqual(['verified', true]);
    expect(eqFilters).toContainEqual(['is_hidden', false]);
  });

  it('returns nothing for a term made only of delimiters', async () => {
    const { supabase, orFilters } = createClient({ list: [member] });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const result = await repo.search('(),', 5);

    expect(result).toEqual([]);
    expect(orFilters).toHaveLength(0);
  });

  it('lower-cases the handle when resolving a profile, hidden or not', async () => {
    const hidden: MemberProfile = { ...member, is_hidden: true };
    const { supabase, eqFilters } = createClient({ single: hidden });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const result = await repo.getByUsername('Ahmad');

    expect(result).toEqual(hidden);
    expect(eqFilters).toContainEqual(['username', 'ahmad']);
    // The uniqueness check and the profile route decide for themselves; this
    // read must still find a hidden row rather than report the handle is free.
    expect(eqFilters).not.toContainEqual(['is_hidden', false]);
  });

  it('resolves a hidden member in the by-id and batch reads an existing thread needs', async () => {
    const { supabase, eqFilters, inFilters } = createClient({ list: [member], single: member });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    await repo.getById('u-1');
    await repo.getMany(['u-1']);

    expect(eqFilters).not.toContainEqual(['is_hidden', false]);
    expect(inFilters).toContainEqual(['id', ['u-1']]);
  });

  it('takes the last-seen stamp only in the roster read (ADR 0212)', async () => {
    const directory = createClient({ list: [member] });
    await createPublicUsersRepository(
      directory.supabase as unknown as SupabaseClient<Database>
    ).list(8);
    expect(directory.builder.select).toHaveBeenCalledWith(
      expect.not.stringContaining('last_seen_at')
    );

    const roster = createClient({ list: [member] });
    await createPublicUsersRepository(
      roster.supabase as unknown as SupabaseClient<Database>
    ).getMany(['u-1']);
    expect(roster.builder.select).toHaveBeenCalledWith(expect.stringContaining('last_seen_at'));
  });

  it('reads only the online window of listed members for presence (ADR 0262)', async () => {
    const { supabase, builder, eqFilters, inFilters } = createClient({
      list: [{ id: 'u-1', last_seen_at: '2026-12-10T09:00:00.000Z' } as PublicUser],
    });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);
    const since = new Date('2026-12-10T08:56:00.000Z');

    const rows = await repo.onlineAmong(['u-1', 'u-1'], since);

    expect(builder.select).toHaveBeenCalledWith('id, last_seen_at');
    expect(inFilters).toContainEqual(['id', ['u-1']]);
    expect(eqFilters).toContainEqual(['verified', true]);
    expect(eqFilters).toContainEqual(['is_hidden', false]);
    expect(builder.gt).toHaveBeenCalledWith('last_seen_at', since.toISOString());
    expect(rows).toEqual([{ id: 'u-1', lastSeenAt: '2026-12-10T09:00:00.000Z' }]);
  });

  it('falls back to the neutral wording until the gender column lands on the remote (ADR 0041)', async () => {
    const { supabase, builder } = createClient({ single: member });
    builder.maybeSingle
      .mockResolvedValueOnce({
        data: null,
        error: { code: '42703', message: 'column users.gender does not exist' },
      })
      .mockResolvedValueOnce({ data: member, error: null });
    const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

    const result = await repo.getByUsername('ahmad');

    expect(result?.gender).toBeNull();
    expect(builder.select).toHaveBeenCalledTimes(2);
  });

  describe('read failures (#404)', () => {
    it.each([
      ['list', (repo: ReturnType<typeof createPublicUsersRepository>) => repo.list(8)],
      ['count', (repo: ReturnType<typeof createPublicUsersRepository>) => repo.count()],
      [
        'listVerifiedHandles',
        (repo: ReturnType<typeof createPublicUsersRepository>) => repo.listVerifiedHandles(10),
      ],
      ['search', (repo: ReturnType<typeof createPublicUsersRepository>) => repo.search('ahmad', 5)],
      [
        'getByUsername',
        (repo: ReturnType<typeof createPublicUsersRepository>) => repo.getByUsername('ahmad'),
      ],
      ['getById', (repo: ReturnType<typeof createPublicUsersRepository>) => repo.getById('u-1')],
      [
        'onlineAmong',
        (repo: ReturnType<typeof createPublicUsersRepository>) =>
          repo.onlineAmong(['u-1'], new Date('2026-12-10T08:56:00.000Z')),
      ],
    ] as const)('rejects %s on a database error', async (operation, call) => {
      const { supabase } = createClient({ error: DB_ERROR });
      const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

      await expect(call(repo)).rejects.toBeInstanceOf(RepositoryError);
      await expect(call(repo)).rejects.toMatchObject({ operation });
      expect(loggerError).toHaveBeenCalled();
    });

    it('returns null from getByUsername only when no row matched', async () => {
      const { supabase } = createClient({ error: NO_ROWS });
      const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

      await expect(repo.getByUsername('missing')).resolves.toBeNull();
    });

    it('returns empty data for a genuinely empty roster and search', async () => {
      const { supabase } = createClient({});
      const repo = createPublicUsersRepository(supabase as unknown as SupabaseClient<Database>);

      await expect(repo.list(8)).resolves.toEqual([]);
      await expect(repo.count()).resolves.toBe(0);
      await expect(repo.search('nobody', 5)).resolves.toEqual([]);
    });
  });
});
