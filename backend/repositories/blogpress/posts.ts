import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/backend/models/database.types';
import { COMMUNITY_COMPOSER_SERVER_COPY } from '@/backend/services/community/community-composer-copy';
import type {
  Post,
  PostSummary,
  PostCategory,
  PostTag,
  PostAuthor,
  PostAuthorSummary,
  PublishedPostsResult,
  PublishedFeedResult,
  RestorePostSnapshot,
  PostSitemapEntry,
  PostStatus,
} from '@/shared/contracts/blogpress';
import type { PostInput } from '@/shared/contracts/community';
import type {
  PostsRepository,
  PostsSyncPage,
} from '@/backend/repositories/blogpress/posts-repository';
import {
  afterSyncPosition,
  encodeSyncCursor,
  positionFor,
  type SyncCursor,
} from '@/backend/shared/sync-page';
import { SYNC_PAGE_SIZE, SYNC_TOMBSTONE_RETENTION_MS } from '@/shared/contracts/sync-page';
import { decodeFeedCursor, encodeFeedCursor, feedCursorFilter } from './feed-cursor';
import { estimateReadingTime, postExcerpt } from '@/shared/reading-time';
import { sanitizeOrFilterTerm } from '@/backend/shared/postgrest-or-filter';
import { isNotFoundError, repositoryFailure } from '@/backend/shared/repository-error';
import { AppError } from '@/backend/shared/errors';

const PUBLISHED_POSTS_FILTER =
  'or(status.eq.published,and(status.eq.scheduled,publish_at.lte.now))';

/** Card projection used by the public feed and related posts — includes `content`. */
const POST_SUMMARY_COLUMNS =
  'id, author_id, slug, content, status, cover_image, meta_title, meta_desc, published_at, publish_at, view_count, featured, community_visible, reading_time_minutes, created_at, updated_at';

type Client = SupabaseClient<Database>;

export function createPostsRepository(
  supabase: Client,
  now: () => number = Date.now
): PostsRepository {
  async function resolveCategoryIdBySlug(slug: string): Promise<string | null> {
    const { data, error } = await supabase
      .from('community_categories')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();

    if (error) throw repositoryFailure('blogpress.resolveCategoryIdBySlug', error);

    return data?.id ?? null;
  }

  async function postIdsForCategory(categoryId: string): Promise<string[]> {
    const { data, error } = await supabase
      .from('post_categories')
      .select('post_id')
      .eq('category_id', categoryId);

    if (error) throw repositoryFailure('blogpress.postIdsForCategory', error);

    return (data ?? []).map((row) => row.post_id);
  }

  function mapCategoryRows(
    rows: Array<{ community_categories: PostCategory | null }>
  ): PostCategory[] {
    const seen = new Set<string>();
    const categories: PostCategory[] = [];
    for (const row of rows) {
      const category = row.community_categories;
      if (category && !seen.has(category.id)) {
        seen.add(category.id);
        categories.push(category);
      }
    }
    return categories;
  }

  function mapTagRows(rows: Array<{ community_tags: PostTag | null }>): PostTag[] {
    const seen = new Set<string>();
    const tags: PostTag[] = [];
    for (const row of rows) {
      const tag = row.community_tags;
      if (tag && !seen.has(tag.id)) {
        seen.add(tag.id);
        tags.push(tag);
      }
    }
    return tags;
  }

  function buildTagMapByPost(
    rows: Array<{ post_id: string; community_tags: PostTag | null }>
  ): Record<string, PostTag[]> {
    const result: Record<string, PostTag[]> = {};
    for (const row of rows) {
      if (!row.community_tags) continue;
      (result[row.post_id] ??= []).push(row.community_tags);
    }
    return result;
  }

  /**
   * The stored row for `(author_id, client_id)`, read back when a create replay
   * loses the last-write-wins comparison: the write is a no-op success that
   * reports the winner rather than surfacing an error.
   */
  async function getPostByClientId(authorId: string, clientId: string): Promise<Post | null> {
    const { data, error } = await supabase
      .from('posts')
      .select('*')
      .eq('author_id', authorId)
      .eq('client_id', clientId)
      .maybeSingle();

    if (error) throw repositoryFailure('blogpress.getPostByClientId', error);

    return (data as Post) ?? null;
  }

  return {
    async getPublishedPosts(
      page: number,
      query: string,
      pageSize: number,
      categorySlug?: string
    ): Promise<PublishedPostsResult> {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      let postIds: string[] | null = null;
      if (categorySlug) {
        const categoryId = await resolveCategoryIdBySlug(categorySlug);
        if (!categoryId) {
          return { posts: [], totalPages: 0 };
        }
        postIds = await postIdsForCategory(categoryId);
      }

      let queryBuilder = supabase
        .from('posts')
        .select(POST_SUMMARY_COLUMNS, { count: 'exact' })
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null);

      if (postIds) {
        queryBuilder = queryBuilder.in('id', postIds);
      }

      const search = sanitizeOrFilterTerm(query);
      if (search) {
        queryBuilder = queryBuilder.or(`content.ilike.%${search}%,meta_desc.ilike.%${search}%`);
      }

      const {
        data: posts,
        count,
        error,
      } = await queryBuilder
        .order('published_at', { ascending: false, nullsFirst: true })
        .range(from, to);

      if (error) throw repositoryFailure('blogpress.getPublishedPosts', error);

      return {
        posts: (posts as PostSummary[]) ?? [],
        totalPages: Math.ceil((count ?? 0) / pageSize),
      };
    },

    async getPublishedFeed(
      cursor: string | null,
      query: string,
      pageSize: number,
      categorySlug?: string,
      authorId?: string
    ): Promise<PublishedFeedResult> {
      const decoded = cursor ? decodeFeedCursor(cursor) : null;

      let postIds: string[] | null = null;
      if (categorySlug) {
        const categoryId = await resolveCategoryIdBySlug(categorySlug);
        if (!categoryId) {
          return { posts: [], nextCursor: null };
        }
        postIds = await postIdsForCategory(categoryId);
      }

      let queryBuilder = supabase
        .from('posts')
        .select(POST_SUMMARY_COLUMNS)
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null);

      if (authorId) {
        queryBuilder = queryBuilder.eq('author_id', authorId);
      }

      if (postIds) {
        queryBuilder = queryBuilder.in('id', postIds);
      }

      const search = sanitizeOrFilterTerm(query);
      if (search) {
        queryBuilder = queryBuilder.or(`content.ilike.%${search}%,meta_desc.ilike.%${search}%`);
      }

      if (decoded) {
        queryBuilder = queryBuilder.or(feedCursorFilter(decoded));
      }

      // Fetch one extra row to know whether another page exists without a COUNT.
      const { data, error } = await queryBuilder
        .order('published_at', { ascending: false, nullsFirst: true })
        .order('id', { ascending: false })
        .limit(pageSize + 1);

      if (error) throw repositoryFailure('blogpress.getPublishedFeed', error);

      const rows = (data as PostSummary[]) ?? [];
      const hasMore = rows.length > pageSize;
      const posts = hasMore ? rows.slice(0, pageSize) : rows;
      const last = posts[posts.length - 1];

      return {
        posts,
        nextCursor:
          hasMore && last
            ? encodeFeedCursor({ publishedAt: last.published_at, id: last.id })
            : null,
      };
    },

    async getFollowingFeed(
      cursor: string | null,
      query: string,
      pageSize: number
    ): Promise<PublishedFeedResult> {
      // `following_feed` is the personal view: my posts plus my followees',
      // minus either side of a block. It is read as the caller (RLS), which is
      // why the same filters below are the only ones it needs - the view cannot
      // answer for a viewer who is not signed in.
      const decoded = cursor ? decodeFeedCursor(cursor) : null;

      let queryBuilder = supabase
        .from('following_feed')
        .select(POST_SUMMARY_COLUMNS)
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null);

      const search = sanitizeOrFilterTerm(query);
      if (search) {
        queryBuilder = queryBuilder.or(`content.ilike.%${search}%,meta_desc.ilike.%${search}%`);
      }

      if (decoded) {
        queryBuilder = queryBuilder.or(feedCursorFilter(decoded));
      }

      const { data, error } = await queryBuilder
        .order('published_at', { ascending: false, nullsFirst: true })
        .order('id', { ascending: false })
        .limit(pageSize + 1);

      if (error) throw repositoryFailure('blogpress.getFollowingFeed', error);

      const rows = (data as PostSummary[]) ?? [];
      const hasMore = rows.length > pageSize;
      const posts = hasMore ? rows.slice(0, pageSize) : rows;
      const last = posts[posts.length - 1];

      return {
        posts,
        nextCursor:
          hasMore && last
            ? encodeFeedCursor({ publishedAt: last.published_at, id: last.id })
            : null,
      };
    },

    async getFeaturedPublishedByAuthor(authorId: string): Promise<PostSummary | null> {
      const { data, error } = await supabase
        .from('posts')
        .select(POST_SUMMARY_COLUMNS)
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null)
        .eq('author_id', authorId)
        .eq('featured', true)
        .order('published_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) throw repositoryFailure('blogpress.getFeaturedPublishedByAuthor', error);
      return (data as PostSummary | null) ?? null;
    },

    async getPublishedPostSlugs(): Promise<string[]> {
      const { data, error } = await supabase
        .from('posts')
        .select('slug')
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null);

      if (error) throw repositoryFailure('blogpress.getPublishedPostSlugs', error);

      return (data ?? []).map((row) => row.slug);
    },

    async getPublishedPostSitemapEntries(): Promise<PostSitemapEntry[]> {
      const { data, error } = await supabase
        .from('posts')
        .select('slug, updated_at')
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null);

      if (error) throw repositoryFailure('blogpress.getPublishedPostSitemapEntries', error);

      return data ?? [];
    },

    async getPublishedPostBySlug(slug: string): Promise<Post | null> {
      const { data, error } = await supabase
        .from('posts')
        .select('*')
        .eq('slug', slug)
        .or(PUBLISHED_POSTS_FILTER)
        .eq('community_visible', true)
        .is('deleted_at', null)
        .single();

      if (error) {
        if (isNotFoundError(error)) return null;
        throw repositoryFailure('blogpress.getPublishedPostBySlug', error);
      }

      return data ? (data as Post) : null;
    },

    async getPostAuthor(authorId: string): Promise<PostAuthor | null> {
      const { data, error } = await supabase
        .from('users')
        .select('username, name, avatar_url, bio')
        .eq('id', authorId)
        .maybeSingle();

      if (error) throw repositoryFailure('blogpress.getPostAuthor', error);

      return data ?? null;
    },

    async getPostAuthors(authorIds: string[]): Promise<Record<string, PostAuthorSummary>> {
      if (authorIds.length === 0) return {};

      const { data, error } = await supabase
        .from('users')
        .select('id, username, name, avatar_url')
        .in('id', authorIds);

      if (error) throw repositoryFailure('blogpress.getPostAuthors', error);

      const authors: Record<string, PostAuthorSummary> = {};
      for (const row of data ?? []) {
        authors[row.id] = {
          username: row.username,
          name: row.name,
          avatar_url: row.avatar_url,
        };
      }
      return authors;
    },

    /**
     * The supply half of the roster (#1952): who has actually published.
     *
     * A bounded read of the published feed's own visibility rules, deduplicated
     * here. It is deliberately a table read rather than a new SQL function: the
     * cached hub prerenders during the build, against the project's current
     * schema, and a function that only exists after the migration merge would
     * fail every build before it. The roster is a 50-row display cap and the
     * check that matters is "three authors": PostgREST's row ceiling is far
     * above the product's whole supply, so a page of it is the honest bound.
     */
    async getPublishedAuthorIds(): Promise<string[]> {
      const { data, error } = await supabase
        .from('posts')
        .select('author_id')
        .eq('status', 'published')
        .eq('community_visible', true)
        .is('deleted_at', null)
        .order('published_at', { ascending: false })
        .limit(1000);

      if (error) throw repositoryFailure('blogpress.getPublishedAuthorIds', error);

      return [...new Set((data ?? []).map((row) => row.author_id))];
    },

    async setPostSource(postId, authorId, source): Promise<void> {
      const { error } = await supabase
        .from('posts')
        .update({ source_kind: source.kind, source_ref: source.ref })
        .eq('id', postId)
        .eq('author_id', authorId);

      if (error) throw repositoryFailure('blogpress.setPostSource', error);
    },

    async getPublishedCategories(): Promise<PostCategory[]> {
      const { data, error } = await supabase
        .from('post_categories')
        .select('community_categories(id, name, slug)');

      if (error) throw repositoryFailure('blogpress.getPublishedCategories', error);

      return mapCategoryRows(data ?? []);
    },

    async getPublishedPostCategories(postId: string): Promise<PostCategory[]> {
      const { data, error } = await supabase
        .from('post_categories')
        .select('community_categories(id, name, slug)')
        .eq('post_id', postId);

      if (error) throw repositoryFailure('blogpress.getPublishedPostCategories', error);

      return mapCategoryRows(data ?? []);
    },

    async incrementPostViewCount(postId: string): Promise<void> {
      const { error } = await supabase.rpc('increment_post_view_count', { p_post_id: postId });

      if (error) throw repositoryFailure('blogpress.incrementPostViewCount', error);
    },

    async listPostsByAuthor(authorId: string, categorySlug?: string): Promise<Post[]> {
      let queryBuilder = supabase
        .from('posts')
        .select('*')
        .eq('author_id', authorId)
        .is('deleted_at', null);

      if (categorySlug) {
        const { data: category, error: categoryError } = await supabase
          .from('community_categories')
          .select('id')
          .eq('user_id', authorId)
          .eq('slug', categorySlug)
          .maybeSingle();
        if (categoryError) {
          throw repositoryFailure('blogpress.listPostsByAuthor.category', categoryError);
        }
        if (!category) {
          return [];
        }
        const postIds = await postIdsForCategory(category.id);
        if (postIds.length === 0) {
          return [];
        }
        queryBuilder = queryBuilder.in('id', postIds);
      }

      const { data, error } = await queryBuilder
        .order('featured', { ascending: false })
        .order('updated_at', { ascending: false });

      if (error) throw repositoryFailure('blogpress.listPostsByAuthor', error);

      return (data as Post[]) ?? [];
    },

    async listPostsByAuthorIncludingDeleted(
      authorId: string,
      cursor?: SyncCursor | null
    ): Promise<PostsSyncPage> {
      const nowMs = now();
      const issuedAt = new Date(nowMs).toISOString();
      const position = cursor ? positionFor(cursor, 'posts') : null;
      const expired =
        position !== null &&
        (position.issuedAt === undefined ||
          Date.parse(position.issuedAt) < nowMs - SYNC_TOMBSTONE_RETENTION_MS);
      const resetRequired = position === null || expired;
      const resume = resetRequired ? null : position;

      let query = supabase.from('posts').select('*').eq('author_id', authorId);
      if (resume) query = query.or(afterSyncPosition(resume, 'id'));

      // One row past the page tells `hasMore` without a count query.
      const { data, error } = await query
        .order('server_updated_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(SYNC_PAGE_SIZE + 1);

      if (error) throw repositoryFailure('blogpress.listPostsByAuthorIncludingDeleted', error);

      const rows = (data ?? []) as Array<Post & { server_updated_at: string }>;
      const hasMore = rows.length > SYNC_PAGE_SIZE;
      const pageRows = hasMore ? rows.slice(0, SYNC_PAGE_SIZE) : rows;
      const last = pageRows.at(-1);
      const nextPosition = last
        ? { stamp: last.server_updated_at, id: last.id, issuedAt }
        : resume
          ? { ...resume, issuedAt }
          : null;

      return {
        posts: pageRows,
        cursor: encodeSyncCursor({ posts: nextPosition }),
        hasMore,
        resetRequired,
      };
    },

    async getPostExcerptById(id: string): Promise<string | null> {
      const { data, error } = await supabase
        .from('posts')
        .select('content, meta_desc')
        .eq('id', id)
        .is('deleted_at', null)
        .single();

      if (error) {
        if (isNotFoundError(error)) return null;
        throw repositoryFailure('blogpress.getPostExcerptById', error);
      }

      return data ? postExcerpt(data.content, data.meta_desc ?? '') : null;
    },

    async getPostForUser(id: string, userId: string): Promise<Post | null> {
      const { data, error } = await supabase
        .from('posts')
        .select('*')
        .eq('id', id)
        .eq('author_id', userId)
        .is('deleted_at', null)
        .single();

      if (error) {
        if (isNotFoundError(error)) return null;
        throw repositoryFailure('blogpress.getPostForUser', error);
      }

      return (data as Post) ?? null;
    },

    getPostByClientId,

    async createPost(authorId: string, input?: PostInput): Promise<{ id: string }> {
      // An offline-created draft carries the id its device minted (ADR-0029), so
      // the row the server creates is the same row the Local Store already keys
      // on and a replayed write is an idempotent upsert, never a duplicate.
      const id = input?.id ?? input?.clientId ?? crypto.randomUUID();
      const clientId = input?.clientId ?? id;

      // `upsert_post` applies last-write-wins (ADR-0033) on the
      // `(author_id, client_id)` identity, so a create whose response was lost
      // and is replayed after another device edited the post does not write the
      // original columns and the older `updated_at` back over the newer edit. A
      // conflict that loses returns no row; the stored winner is read back below
      // so the stale replay is still a success.
      const { data, error } = await supabase.rpc('upsert_post', {
        p_id: id,
        p_author_id: authorId,
        p_client_id: clientId,
        p_slug: input?.slug ?? `post-${id.slice(0, 8)}`,
        p_content: input?.content ?? null,
        p_cover_image: input?.cover_image ?? null,
        p_meta_title: input?.meta_title ?? null,
        p_meta_desc: input?.meta_desc ?? null,
        p_reading_time_minutes: input?.content ? estimateReadingTime(input.content) : 0,
        p_updated_at: input?.updatedAt ?? new Date().toISOString(),
      });

      if (error) throw new Error('فشل إنشاء المنشور');

      const stored = data?.[0];
      if (stored) return { id: stored.id };

      const winner = await getPostByClientId(authorId, clientId);
      if (!winner) throw new Error('فشل إنشاء المنشور');

      return { id: winner.id };
    },

    /**
     * Create and publish a new post in one write (#527).
     *
     * The server-owned columns are set by `public.create_and_publish_post`
     * (SECURITY DEFINER), never sent from the browser: `upsert_post` runs as the
     * caller and the column guard refuses a client insert that sets `status`,
     * `published_at` or `community_visible`. The function resolves the author
     * from `auth.uid()` like every other publication transition.
     */
    async createAndPublishPost(
      _authorId: string,
      input: PostInput
    ): Promise<{ id: string; slug: string }> {
      const { data, error } = await supabase.rpc('create_and_publish_post', {
        p_slug: input.slug,
        p_content: input.content ?? null,
        p_cover_image: input.cover_image ?? null,
        p_meta_title: input.meta_title ?? null,
        p_meta_desc: input.meta_desc ?? null,
        p_reading_time_minutes: input.content ? estimateReadingTime(input.content) : 0,
      });

      if (error) throw new Error(COMMUNITY_COMPOSER_SERVER_COPY.publishFailed);

      const stored = data?.[0];
      if (!stored) throw new Error(COMMUNITY_COMPOSER_SERVER_COPY.publishFailed);

      return { id: stored.id, slug: stored.slug };
    },

    async updatePost(postId: string, authorId: string, data: PostInput): Promise<void> {
      // Never spread `data`: its camelCase offline fields are not DB columns and
      // PostgREST rejects them (PGRST204). Build the payload column by column.
      //
      // `status` and `publish_at` are deliberately absent: `posts` treats them as
      // server-owned, a database trigger refuses a client write that moves them
      // (#526), and every transition has its own endpoint — publish,
      // save-and-publish, unpublish and schedule call the gated RPCs below.
      const payload: Database['public']['Tables']['posts']['Update'] = {
        updated_at: data.updatedAt ?? new Date().toISOString(),
        ...(data.slug !== undefined ? { slug: data.slug } : {}),
        ...(data.content !== undefined
          ? { content: data.content, reading_time_minutes: estimateReadingTime(data.content) }
          : {}),
        ...(data.cover_image !== undefined ? { cover_image: data.cover_image } : {}),
        ...(data.meta_title !== undefined ? { meta_title: data.meta_title } : {}),
        ...(data.meta_desc !== undefined ? { meta_desc: data.meta_desc } : {}),
        ...(data.clientId !== undefined ? { client_id: data.clientId } : {}),
      };

      let query = supabase.from('posts').update(payload).eq('id', postId).eq('author_id', authorId);

      // Last-write-wins (ADR-0029): a replayed older edit must not invert a
      // newer server state; a fresh online save has no bound.
      if (data.updatedAt) query = query.lte('updated_at', data.updatedAt);

      const { error } = await query;

      if (error) {
        // The controller forwards this message to the editor, so it is Arabic
        // like every other failure here — a raw PostgREST message would render
        // English inside an Arabic toast (#475).
        throw new Error('فشل حفظ المنشور');
      }
    },

    /**
     * Publish a draft, optionally saving the editor's fields in the same write.
     *
     * The transition runs in `public.publish_post` (SECURITY DEFINER, #526): it
     * resolves the author from `auth.uid()`, checks the published cap in the same
     * transaction and sets the server-owned columns, so neither the browser's
     * publishable key nor the MCP bridge session can reach that state any other
     * way. `authorId` stays in the signature for the callers' contract; the
     * database is what scopes the row.
     */
    async saveAndPublishPost(
      postId: string,
      _authorId: string,
      data: PostInput
    ): Promise<{ slug: string }> {
      // The editor-owned columns only: the RPC sets the publication ones.
      type PublishFields = Pick<
        Database['public']['Tables']['posts']['Update'],
        'slug' | 'content' | 'reading_time_minutes' | 'cover_image' | 'meta_title' | 'meta_desc'
      >;

      const fields: PublishFields = {
        slug: data.slug,
        ...(data.content !== undefined
          ? { content: data.content, reading_time_minutes: estimateReadingTime(data.content) }
          : {}),
        ...(data.cover_image !== undefined ? { cover_image: data.cover_image } : {}),
        ...(data.meta_title !== undefined ? { meta_title: data.meta_title } : {}),
        ...(data.meta_desc !== undefined ? { meta_desc: data.meta_desc } : {}),
      };

      const { data: slug, error } = await supabase.rpc('publish_post', {
        p_post_id: postId,
        p_fields: fields as Json,
      });

      if (error || !slug) throw new Error(COMMUNITY_COMPOSER_SERVER_COPY.publishFailed);

      return { slug };
    },

    async publishPost(postId: string, _authorId: string): Promise<{ slug: string }> {
      const { data: slug, error } = await supabase.rpc('publish_post', {
        p_post_id: postId,
      });

      if (error || !slug) throw new Error(COMMUNITY_COMPOSER_SERVER_COPY.publishFailed);

      return { slug };
    },

    async unpublishPost(postId: string, _authorId: string): Promise<{ slug: string }> {
      const { data: slug, error } = await supabase.rpc('unpublish_post', {
        p_post_id: postId,
      });

      if (error || !slug) throw new Error('فشل إلغاء نشر المنشور');

      return { slug };
    },

    async schedulePost(
      postId: string,
      _authorId: string,
      publishAt: string
    ): Promise<{ slug: string }> {
      const { data: slug, error } = await supabase.rpc('schedule_post', {
        p_post_id: postId,
        p_publish_at: publishAt,
      });

      if (error || !slug) throw new Error('فشل جدولة المنشور');

      return { slug };
    },

    async deletePost(
      postId: string,
      authorId: string,
      updatedAt?: string
    ): Promise<{ slug: string | null; updatedAt: string | null }> {
      // Tombstone, not a hard delete (ADR-0029): a replayed delete resolves as
      // success instead of PGRST116 → 500 → an Outbox entry that retries
      // forever, and the row identity survives so the write stays replayable.
      // Reads exclude the row via `deleted_at is null`.
      const stamp = updatedAt ?? new Date().toISOString();
      const { data, error } = await supabase
        .from('posts')
        .update({ deleted_at: stamp, updated_at: stamp })
        .eq('id', postId)
        .eq('author_id', authorId)
        // LWW: an older replayed delete must not re-stamp a newer row.
        .lte('updated_at', stamp)
        .select('slug')
        .maybeSingle();

      if (error) throw new Error('فشل حذف المنشور');

      // Already gone, or beaten by a newer write: the delete still succeeded and
      // there is no slug left to revalidate, and no stamp the tombstone carries
      // (an undo that handed this back would name a version it never wrote).
      return { slug: data?.slug ?? null, updatedAt: data ? stamp : null };
    },

    /**
     * Undo a delete by reviving its tombstone (#528, #1518).
     *
     * `public.restore_post` looks the row up by id or slug under
     * `auth.uid()`, clears `deleted_at` and keeps every other column the row
     * already has — the body included, which is why the request carries no
     * content any more. `updatedAt` is the tombstone's stamp when the caller has
     * one: a row that moved on since refuses with `P0004`, which becomes a 412
     * rather than an overwrite. A missing tombstone answers `P0002`, which
     * surfaces as a 404 instead of the 500 an infrastructure failure would get.
     */
    async restorePost(_authorId: string, snapshot: RestorePostSnapshot): Promise<{ slug: string }> {
      const { data: slug, error } = await supabase.rpc('restore_post', {
        p_snapshot: snapshot,
      });

      if (error) {
        const code = (error as { code?: string }).code;
        if (code === 'P0002') {
          throw new AppError('المنشور المحذوف غير موجود', 404);
        }
        if (code === 'P0004') {
          // 412, not 409: both clients treat 409 as "later" and would replay an
          // undo that can never apply (ADR-0029's retryable set).
          throw new AppError(
            'تغيَّر المنشور بعد الحذف، فأعِد تحميل الصَّفحة لتستعيد أحدث نُسخة.',
            412,
            'POST_CHANGED'
          );
        }
        throw new Error('فشل استرجاع المنشور');
      }
      if (!slug) throw new Error('فشل استرجاع المنشور');

      return { slug };
    },

    async setPostFeatured(postId: string, _authorId: string, featured: boolean): Promise<void> {
      const { error } = await supabase.rpc('set_post_featured', {
        p_post_id: postId,
        p_featured: featured,
      });

      if (error) throw new Error('فشل تحديث تثبيت المنشور');
    },

    async listCategoriesByAuthor(authorId: string): Promise<PostCategory[]> {
      const { data, error } = await supabase
        .from('community_categories')
        .select('id, name, slug')
        .eq('user_id', authorId)
        .order('created_at', { ascending: true });

      if (error) throw repositoryFailure('blogpress.listCategoriesByAuthor', error);

      return (data as PostCategory[]) ?? [];
    },

    async createCategory(authorId: string, name: string, slug: string): Promise<PostCategory> {
      const { data, error } = await supabase
        .from('community_categories')
        .insert({ user_id: authorId, name, slug })
        .select('id, name, slug')
        .single();

      if (error) throw new Error('فشل إنشاء التصنيف');

      return data as PostCategory;
    },

    async deleteCategory(categoryId: string, authorId: string): Promise<void> {
      const { error } = await supabase
        .from('community_categories')
        .delete()
        .eq('id', categoryId)
        .eq('user_id', authorId);

      if (error) throw new Error('فشل حذف التصنيف');
    },

    async getPostCategories(postId: string): Promise<PostCategory[]> {
      const { data, error } = await supabase
        .from('post_categories')
        .select('community_categories(id, name, slug)')
        .eq('post_id', postId);

      if (error) throw repositoryFailure('blogpress.getPostCategories', error);

      return mapCategoryRows(data ?? []);
    },

    async setPostCategories(
      postId: string,
      _authorId: string,
      categoryIds: string[]
    ): Promise<void> {
      await supabase.from('post_categories').delete().eq('post_id', postId);

      if (categoryIds.length === 0) return;

      const rows = categoryIds.map((category_id) => ({ post_id: postId, category_id }));
      const { error } = await supabase.from('post_categories').insert(rows);
      if (error) throw new Error('فشل تحديث تصنيفات المنشور');
    },

    async getPublishedPostTags(postId: string): Promise<PostTag[]> {
      const { data, error } = await supabase
        .from('post_tags')
        .select('community_tags(id, name, slug)')
        .eq('post_id', postId);

      if (error) throw repositoryFailure('blogpress.getPublishedPostTags', error);

      return mapTagRows(data ?? []);
    },

    async listTagsByAuthor(authorId: string): Promise<PostTag[]> {
      const { data, error } = await supabase
        .from('community_tags')
        .select('id, name, slug')
        .eq('user_id', authorId)
        .order('created_at', { ascending: true });

      if (error) throw repositoryFailure('blogpress.listTagsByAuthor', error);

      return (data as PostTag[]) ?? [];
    },

    async createTag(authorId: string, name: string, slug: string): Promise<PostTag> {
      const { data, error } = await supabase
        .from('community_tags')
        .insert({ user_id: authorId, name, slug })
        .select('id, name, slug')
        .single();

      if (error) throw new Error('فشل إنشاء الوسم');

      return data as PostTag;
    },

    async deleteTag(tagId: string, authorId: string): Promise<void> {
      const { error } = await supabase
        .from('community_tags')
        .delete()
        .eq('id', tagId)
        .eq('user_id', authorId);

      if (error) throw new Error('فشل حذف الوسم');
    },

    async getPostTags(postId: string): Promise<PostTag[]> {
      const { data, error } = await supabase
        .from('post_tags')
        .select('community_tags(id, name, slug)')
        .eq('post_id', postId);

      if (error) throw repositoryFailure('blogpress.getPostTags', error);

      return mapTagRows(data ?? []);
    },

    async getPostTagsByPostIds(postIds: string[]): Promise<Record<string, PostTag[]>> {
      if (postIds.length === 0) return {};
      const { data, error } = await supabase
        .from('post_tags')
        .select('post_id, community_tags(id, name, slug)')
        .in('post_id', postIds);

      if (error) throw repositoryFailure('blogpress.getPostTagsByPostIds', error);

      return buildTagMapByPost(data ?? []);
    },

    async setPostTags(postId: string, _authorId: string, tagIds: string[]): Promise<void> {
      await supabase.from('post_tags').delete().eq('post_id', postId);

      if (tagIds.length === 0) return;

      const rows = tagIds.map((tag_id) => ({ post_id: postId, tag_id }));
      const { error } = await supabase.from('post_tags').insert(rows);
      if (error) throw new Error('فشل تحديث وسوم المنشور');
    },

    async bulkActionPosts(
      postIds: string[],
      authorId: string,
      action: 'publish' | 'unpublish' | 'delete'
    ): Promise<{ affected: number; slugs: string[] }> {
      if (action === 'delete') {
        // Same tombstone + LWW guard as a single delete, so a replay cannot
        // re-stamp a newer row and a bulk delete stays idempotent.
        const stamp = new Date().toISOString();
        const { data: deleted, error } = await supabase
          .from('posts')
          .update({ deleted_at: stamp, updated_at: stamp })
          .in('id', postIds)
          .eq('author_id', authorId)
          .lte('updated_at', stamp)
          .select('slug');
        if (error) throw new Error('فشل حذف المنشورات');
        return { affected: deleted.length, slugs: deleted.map((row) => row.slug) };
      }

      // The status transition is server-owned (#526), so the batch runs in
      // `bulk_publish_posts`: one published-cap check for the rows that are not
      // already published, one update, author resolved from `auth.uid()`.
      const { data: updated, error } = await supabase.rpc('bulk_publish_posts', {
        p_post_ids: postIds,
        p_publish: action === 'publish',
      });

      if (error) throw new Error('فشل تحديث حالة المنشورات');

      const slugs = updated ?? [];
      return { affected: slugs.length, slugs };
    },

    async resolveBulkPublishTargets(
      postIds: string[],
      authorId: string
    ): Promise<{ transitionIds: string[]; alreadyPublishedIds: string[] }> {
      if (postIds.length === 0) return { transitionIds: [], alreadyPublishedIds: [] };

      const { data, error } = await supabase
        .from('posts')
        .select('id, status')
        .in('id', postIds)
        .eq('author_id', authorId)
        .is('deleted_at', null);

      if (error) throw repositoryFailure('blogpress.resolveBulkPublishTargets', error);

      const transitionIds: string[] = [];
      const alreadyPublishedIds: string[] = [];
      for (const row of data ?? []) {
        if (row.status === 'published') {
          alreadyPublishedIds.push(row.id);
        } else {
          transitionIds.push(row.id);
        }
      }

      return { transitionIds, alreadyPublishedIds };
    },

    /**
     * How many of the selected owned posts sit in `status` right now (#603).
     *
     * The bulk unpublish pre-check charges one drafts slot per row that leaves
     * `published`, which the selection length cannot answer: an already-draft
     * row is a no-op and a scheduled row is already counted in the drafts
     * bucket. The RPC's own `assert_owned_item_cap` remains the enforcement
     * point; this read only decides what the 402 nudge is measured against.
     */
    async countPostsInStatus(
      postIds: string[],
      authorId: string,
      status: PostStatus
    ): Promise<number> {
      if (postIds.length === 0) return 0;

      const { count, error } = await supabase
        .from('posts')
        .select('id', { count: 'exact', head: true })
        .in('id', postIds)
        .eq('author_id', authorId)
        .eq('status', status)
        .is('deleted_at', null);

      if (error) throw repositoryFailure('blogpress.countPostsInStatus', error);

      return count ?? 0;
    },

    async bulkSetPostCategories(
      postIds: string[],
      authorId: string,
      categoryId: string
    ): Promise<void> {
      const { data: owned, error: ownedError } = await supabase
        .from('posts')
        .select('id')
        .in('id', postIds)
        .eq('author_id', authorId);

      if (ownedError) throw repositoryFailure('blogpress.bulkSetPostCategories.owned', ownedError);

      const ownedIds = (owned ?? []).map((row) => row.id);
      if (ownedIds.length === 0) return;

      await supabase.from('post_categories').delete().in('post_id', ownedIds);

      const rows = ownedIds.map((post_id) => ({ post_id, category_id: categoryId }));
      const { error } = await supabase.from('post_categories').insert(rows);
      if (error) throw new Error('فشل تحديث تصنيف المنشورات');
    },
  };
}
