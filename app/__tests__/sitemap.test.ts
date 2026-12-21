import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The `/u/` entries come from the same public roster the hub draws (#2046), so
 * this file exercises the real loader against a stubbed database. `unstable_cache`
 * is the tag store, not the rule, so it is the identity here; mocking the loader
 * instead would only assert whatever the test itself wrote into the mock.
 */
const mockListMembers = vi.fn();
const mockPublishedAuthorIds = vi.fn();
const mockPublishedPostSitemapEntries = vi.fn();

vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
}));

vi.mock('@/backend/config/supabase', () => ({
  getPublicSupabase: () => ({}),
}));

vi.mock('@/backend/config/blogpress', () => ({
  createBlogpressPostsModule: () => ({
    repository: {
      getPublishedAuthorIds: (...args: unknown[]) => mockPublishedAuthorIds(...args),
      getPublishedPostSitemapEntries: (...args: unknown[]) =>
        mockPublishedPostSitemapEntries(...args),
    },
  }),
  createBlogpressAdminPostsModule: () => ({ repository: {} }),
}));

vi.mock('@/backend/config/users', () => ({
  createPublicUsersRepositoryServer: () => ({
    list: (...args: unknown[]) => mockListMembers(...args),
  }),
}));

vi.mock('@/backend/loaders/quran', () => ({
  loadSurahNumbers: async () => [1, 2],
}));

import sitemap from '@/app/sitemap';
import { COMMUNITY_ROSTER_AUTHOR_FLOOR } from '@/backend/loaders/community';
import type { PublicUser } from '@/shared/contracts/users';

// The redirect table is the source of truth for which roots are tabs of the
// door (ADR-0168). Reading it from the config, rather than repeating the list,
// is what makes a new tab fail here instead of in a crawl report.
const require = createRequire(import.meta.url);
const { redirects } = require('../../next.config.js') as {
  redirects: () => Promise<Array<{ source: string }>>;
};

/** The path and query a crawler would fetch, which is what the sitemap lists. */
function sitemapPaths(entries: Awaited<ReturnType<typeof sitemap>>): string[] {
  return entries.map((entry) => {
    const url = new URL(entry.url);
    return `${url.pathname}${url.search}`;
  });
}

function member(id: string, username: string): PublicUser {
  return { id, username, name: username, avatar_url: null, bio: null, verified: true };
}

// Enough authors to reach the floor from the constant itself, plus two accounts
// that have never published: the roster the audit found on 2026-11-29.
const authors = Array.from({ length: COMMUNITY_ROSTER_AUTHOR_FLOOR }, (_, index) =>
  member(`u-${index + 1}`, `author-${index + 1}`)
);
const firstAuthor = authors[0]!;
const nonAuthors = [member('u-99', 'new-member'), member('u-98', 'another-member')];
const directory = [...authors, ...nonAuthors];

function profilePaths(paths: string[]): string[] {
  return paths.filter((path) => path.startsWith('/u/'));
}

describe('sitemap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMembers.mockResolvedValue(directory);
    mockPublishedAuthorIds.mockResolvedValue([]);
    mockPublishedPostSitemapEntries.mockResolvedValue([]);
  });

  it('lists clean public documents and no tab URLs', async () => {
    const paths = sitemapPaths(await sitemap());

    expect(paths).toEqual(
      expect.arrayContaining([
        '/news',
        '/rates',
        '/scan',
        '/quran',
        '/athkar',
        '/notes',
        '/calculator',
        '/habitflow',
        '/spendtrack',
      ])
    );
    expect(paths.filter((path) => path.startsWith('/?tab='))).toEqual([]);
    // LinkSnap has no standalone page: its root is still a tab of the door.
    expect(paths).not.toContain('/linksnap');
  });

  it('keeps the pages under an app root that are still their own document', async () => {
    const paths = sitemapPaths(await sitemap());

    expect(paths).toContain('/athkar/evening');
    expect(paths).toContain('/quran/1');
    expect(paths).toContain('/quran/2');
  });

  it('lists no path the redirect table answers with a redirect', async () => {
    const paths = sitemapPaths(await sitemap());
    const sources = new Set((await redirects()).map((rule) => rule.source));

    expect(paths.filter((path) => sources.has(path))).toEqual([]);
  });

  it('submits only published authors while the roster is below the author floor', async () => {
    mockPublishedAuthorIds.mockResolvedValue([firstAuthor.id]);

    expect(profilePaths(sitemapPaths(await sitemap()))).toEqual([`/u/${firstAuthor.username}`]);
  });

  it('submits every verified handle once the author floor is reached', async () => {
    mockPublishedAuthorIds.mockResolvedValue(authors.map((author) => author.id));

    expect(profilePaths(sitemapPaths(await sitemap()))).toEqual(
      directory.map((row) => `/u/${row.username}`)
    );
  });
});
