import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { getPublicSupabase } from '@/backend/config/supabase';
import type { Database } from '@/backend/models/database.types';
import {
  createBlogpressAdminPostsModule,
  createBlogpressPostsModule,
} from '@/backend/config/blogpress';
import { createPublicUsersRepositoryServer } from '@/backend/config/users';
import { decodeMemberCursor, encodeMemberCursor } from '@/backend/repositories/users/member-cursor';
import type { Post, PostAuthor, PostTag, PostSummary } from '@/shared/contracts/blogpress';
import type { MemberProfile, PublicUser } from '@/shared/contracts/users';
import type { CommunitySearchResult, MemberPresence } from '@/shared/contracts/community';
import { COMMUNITY_TAGS } from '@/backend/shared/community-cache-tags';
import { ONLINE_WINDOW_MS } from '@/shared/presence';

const COMMUNITY_CACHE_SECONDS = 300;

const pub = () => createBlogpressPostsModule(getPublicSupabase()).repository;

const COMMUNITY_MEMBERS_LIMIT = 50;
// The sitemap needs the whole directory, not the hub's display cap: 50,000 is
// the sitemap protocol's per-file URL ceiling.
const COMMUNITY_SITEMAP_MEMBER_LIMIT = 50_000;
const COMMUNITY_SEARCH_PEOPLE_LIMIT = 5;
const COMMUNITY_SEARCH_POSTS_LIMIT = 6;
const COMMUNITY_MEMBER_POSTS_PAGE_SIZE = 9;

export const loadCommunityIndex = unstable_cache(
  async (cursor: string | null, query: string, pageSize: number, categorySlug?: string) => {
    const feed = await pub().getPublishedFeed(cursor, query, pageSize, categorySlug);

    // `users` is not readable by the anon client the feed runs on, so publishers
    // are joined with the service-role repository and projected down to the
    // public identity only (name + avatar).
    const authorIds = [...new Set(feed.posts.map((post) => post.author_id))];
    const authors = await createBlogpressAdminPostsModule().repository.getPostAuthors(authorIds);

    return {
      posts: feed.posts.map((post) => ({
        ...post,
        author: authors[post.author_id] ?? null,
      })),
      nextCursor: feed.nextCursor,
    };
  },
  ['community-index'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.index] }
);

export const loadPublishedPostSlugs = unstable_cache(
  () => pub().getPublishedPostSlugs(),
  ['community-slugs'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.slugs] }
);

export const loadPublishedPostSitemapEntries = unstable_cache(
  () => pub().getPublishedPostSitemapEntries(),
  ['community-sitemap'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.slugs] }
);

export const loadPublishedCategories = unstable_cache(
  () => pub().getPublishedCategories(),
  ['community-categories'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.categories] }
);

export const loadPublishedPostCategories = unstable_cache(
  (postId: string) => pub().getPublishedPostCategories(postId),
  ['community-post-categories'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.postCategories] }
);

export const loadCommunityPost = unstable_cache(
  async (
    slug: string
  ): Promise<{
    post: Post;
    author: PostAuthor | null;
    postTags: PostTag[];
  } | null> => {
    const repository = createBlogpressPostsModule(getPublicSupabase()).repository;

    const post = await repository.getPublishedPostBySlug(slug);
    if (!post) return null;

    const [author, postTags] = await Promise.all([
      createBlogpressAdminPostsModule().repository.getPostAuthor(post.author_id),
      repository.getPublishedPostTags(post.id),
    ]);

    return { post, author, postTags };
  },
  ['community-post'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.post] }
);

/**
 * Published-author floor for the *sitemap* only (#1952, #2046). A profile with
 * no published post is a thin page; the hub's membership list and the index a
 * crawler reads are two different surfaces and no longer share this rule.
 */
export const COMMUNITY_ROSTER_AUTHOR_FLOOR = 3;

/** Pure so the sitemap's own rule can be asserted without a database. */
export function rosterForSupply<T extends { id: string }>(
  members: T[],
  publishedAuthorIds: string[]
): T[] {
  const authors = new Set(publishedAuthorIds);
  if (authors.size >= COMMUNITY_ROSTER_AUTHOR_FLOOR) return members;
  return members.filter((member) => authors.has(member.id));
}

/** The API's own guard: a cursor is a validated sort key, never raw input. */
export function isMemberCursor(raw: string): boolean {
  return decodeMemberCursor(raw) !== null;
}

/** One page of the directory, with the cursor for the page that follows it. */
export interface CommunityMembersPage {
  members: PublicUser[];
  nextCursor: string | null;
}

async function publicDirectoryPage(
  cursor: string | null,
  limit: number
): Promise<CommunityMembersPage> {
  // One extra row is the signal for "more": the projection is light and the
  // cursor comes from the last row the page actually draws.
  const rows = await createPublicUsersRepositoryServer().list(limit + 1, cursor);
  const hasMore = rows.length > limit;
  const members = hasMore ? rows.slice(0, limit) : rows;
  const last = members.at(-1);
  const nextCursor =
    hasMore && last?.created_at
      ? encodeMemberCursor({ createdAt: last.created_at, id: last.id })
      : null;
  return { members, nextCursor };
}

/** A bounded page of the visible directory, shared by every visitor. */
export const loadCommunityMemberPage = unstable_cache(
  async (cursor: string | null = null): Promise<CommunityMembersPage> =>
    publicDirectoryPage(cursor, COMMUNITY_MEMBERS_LIMIT),
  ['community-members-page'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.members, COMMUNITY_TAGS.index] }
);

const COMMUNITY_MEMBERS_MAX_PAGES = 5;

/**
 * The "who's here" roster shown on `/community` and `/community/following`.
 *
 * It is the visible directory, not a consequence of who published: members who
 * have not written a post still belong to the community. Each "load more"
 * appends one cursor to the URL, so the no-JS document can draw the accumulated
 * pages in order. Invalid cursors are dropped and the page count is bounded.
 *
 * The viewer's own row is pinned to the head in the browser, from the session,
 * never here (ADR-0172).
 */
export async function loadCommunityMembers(
  cursors: readonly string[] = []
): Promise<CommunityMembersPage> {
  const accepted = cursors
    .filter((cursor) => decodeMemberCursor(cursor) !== null)
    .slice(0, COMMUNITY_MEMBERS_MAX_PAGES - 1);

  const pages: CommunityMembersPage[] = [];
  let cursor: string | null = null;
  for (let index = 0; index <= accepted.length; index += 1) {
    const page = await loadCommunityMemberPage(cursor);
    pages.push(page);
    if (index === accepted.length || !page.nextCursor) break;
    cursor = accepted[index] ?? null;
  }

  return {
    members: pages.flatMap((page) => page.members),
    nextCursor: pages.at(-1)?.nextCursor ?? null,
  };
}

/**
 * The `/u/` entries for `sitemap.ts` (#2046): only accounts that have published.
 * The hub lists every visible member, but a crawler should not be sent to empty
 * profiles, so this read keeps its own author gate and its own 50,000 ceiling.
 */
export const loadCommunityMemberHandles = unstable_cache(
  async (): Promise<string[]> => {
    const [members, publishedAuthorIds] = await Promise.all([
      createPublicUsersRepositoryServer().list(COMMUNITY_SITEMAP_MEMBER_LIMIT),
      pub().getPublishedAuthorIds(),
    ]);
    return rosterForSupply(members, publishedAuthorIds).map((member) => member.username);
  },
  ['community-member-handles'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.members] }
);

/**
 * Combined people + post suggestions for the search combobox. Not cached: it is
 * keyed on the visitor's keystrokes and served on the request path.
 */
export async function loadCommunitySearch(query: string): Promise<CommunitySearchResult> {
  const trimmed = query.trim();
  if (!trimmed) return { people: [], posts: [] };

  const [people, feed] = await Promise.all([
    createPublicUsersRepositoryServer().search(trimmed, COMMUNITY_SEARCH_PEOPLE_LIMIT),
    pub().getPublishedFeed(null, trimmed, COMMUNITY_SEARCH_POSTS_LIMIT),
  ]);

  return { people, posts: feed.posts };
}

export interface CommunityMemberPage {
  member: MemberProfile;
  posts: PostSummary[];
  nextCursor: string | null;
}

/**
 * The online members of one visible roster page (ADR 0262).
 *
 * Deliberately uncached and session-gated in the controller: it answers one
 * visitor's question about the rows they are looking at, and the window —
 * `ONLINE_WINDOW_MS`, the one `isOnline` predicate every surface uses — means a
 * dot can only ever be lit from a stamp that reads as "here now".
 */
export async function loadCommunityPresence(ids: string[]): Promise<MemberPresence> {
  const since = new Date(Date.now() - ONLINE_WINDOW_MS);
  const rows = await createPublicUsersRepositoryServer().onlineAmong(ids, since);
  return Object.fromEntries(rows.map((row) => [row.id, row.lastSeenAt]));
}

/**
 * The owner's private rows on their own profile: drafts and future-dated
 * scheduled posts. The caller passes the viewer's own client, so RLS - not a
 * service role - decides which rows come back, and the read is deliberately
 * uncached: it is one person's working set, not the cached public page.
 */
export async function loadOwnUnpublishedPosts(
  client: SupabaseClient<Database>,
  authorId: string
): Promise<Post[]> {
  const rows = await createBlogpressPostsModule(client).repository.listPostsByAuthor(authorId);
  return rows
    .filter((post) => post.status === 'draft' || post.status === 'scheduled')
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/**
 * A public member profile plus the first page of their published posts.
 *
 * A hidden member (ADR-0127) stops here, returning `null`: this loader feeds a
 * cached page, so its answer cannot depend on who is asking, and "absent" is
 * what every other public read already says about the row. The row itself is
 * still readable by handle — the uniqueness check and an existing chat thread
 * need it — but not through this door.
 */
export const loadCommunityMember = unstable_cache(
  async (username: string): Promise<CommunityMemberPage | null> => {
    const member = await createPublicUsersRepositoryServer().getByUsername(username);
    if (!member || !member.verified || member.is_hidden) return null;

    const [feed, featured] = await Promise.all([
      pub().getPublishedFeed(null, '', COMMUNITY_MEMBER_POSTS_PAGE_SIZE, undefined, member.id),
      pub().getFeaturedPublishedByAuthor(member.id),
    ]);
    const author = {
      username: member.username,
      name: member.name,
      avatar_url: member.avatar_url,
    };

    const page = feed.posts.map((post) => ({ ...post, author }));
    const posts =
      featured && !page.some((post) => post.id === featured.id)
        ? [{ ...featured, author }, ...page]
        : page;

    return {
      member,
      // A pin sorts first on the author's page; the community feed keeps its
      // chronological order (the pin is the profile's, not everyone's).
      posts: [...posts].sort((a, b) => Number(b.featured) - Number(a.featured)),
      nextCursor: feed.nextCursor,
    };
  },
  ['community-member'],
  { revalidate: COMMUNITY_CACHE_SECONDS, tags: [COMMUNITY_TAGS.memberByUsername] }
);
