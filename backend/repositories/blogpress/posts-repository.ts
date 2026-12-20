import type {
  Post,
  PostCategory,
  PostTag,
  PostAuthor,
  PostAuthorSummary,
  PostSummary,
  PostSourceKind,
  PublishedPostsResult,
  PublishedFeedResult,
  RestorePostSnapshot,
  PostSitemapEntry,
  PostStatus,
} from '@/shared/contracts/blogpress';
import type { PostInput } from '@/shared/contracts/community';
import type { SyncCursor } from '@/backend/shared/sync-page';

/** One bounded, tombstone-inclusive page of the BlogPress sync snapshot (#2630). */
export interface PostsSyncPage {
  posts: Post[];
  cursor: string | null;
  hasMore: boolean;
  /** The incoming cursor was absent or predates tombstone retention: re-snapshot. */
  resetRequired: boolean;
}

export interface PostsRepository {
  getPublishedPosts(
    page: number,
    query: string,
    pageSize: number,
    categorySlug?: string
  ): Promise<PublishedPostsResult>;
  getPublishedFeed(
    cursor: string | null,
    query: string,
    pageSize: number,
    categorySlug?: string,
    authorId?: string
  ): Promise<PublishedFeedResult>;
  /**
   * The signed-in member's personal feed: their own posts and their followees',
   * read from `following_feed` as the caller so RLS decides the rows. A guest
   * gets nothing, which is why the loader refuses to call this without a user.
   */
  getFollowingFeed(
    cursor: string | null,
    query: string,
    pageSize: number
  ): Promise<PublishedFeedResult>;
  getPublishedPostSlugs(): Promise<string[]>;
  getPublishedPostSitemapEntries(): Promise<PostSitemapEntry[]>;
  getPublishedPostBySlug(slug: string): Promise<Post | null>;
  getPostAuthor(authorId: string): Promise<PostAuthor | null>;
  getPostAuthors(authorIds: string[]): Promise<Record<string, PostAuthorSummary>>;
  /**
   * Every author with at least one published post, deduplicated (#1952). The
   * roster is built from supply: while the product has fewer than three authors,
   * it lists only the accounts that have published something.
   */
  getPublishedAuthorIds(): Promise<string[]>;
  /**
   * Records the artifact an already-created draft came from (#1952). Scoped to
   * the author, so the marker cannot be written onto another member's row.
   */
  setPostSource(
    postId: string,
    authorId: string,
    source: { kind: PostSourceKind; ref: string }
  ): Promise<void>;
  getPublishedCategories(): Promise<PostCategory[]>;
  getPublishedPostCategories(postId: string): Promise<PostCategory[]>;
  incrementPostViewCount(postId: string): Promise<void>;
  listPostsByAuthor(authorId: string, categorySlug?: string): Promise<Post[]>;
  /**
   * One bounded keyset page of the owned snapshot for the client pull
   * (ADR-0060, #2630), deliberately unfiltered by `deleted_at`: a tombstone is
   * part of the snapshot so a delete made on another device can land here.
   * Ordered by the server-owned `(server_updated_at, id)` pair; a cursor older
   * than tombstone retention answers `resetRequired` so the client re-snapshots.
   */
  listPostsByAuthorIncludingDeleted(
    authorId: string,
    cursor?: SyncCursor | null
  ): Promise<PostsSyncPage>;
  getPostExcerptById(id: string): Promise<string | null>;
  getPostForUser(id: string, userId: string): Promise<Post | null>;
  /**
   * The stored row for `(author_id, client_id)`, tombstone included. A create
   * replay reads it before the plan cap so an already-live draft does not take
   * a second slot (ADR-0075).
   */
  getPostByClientId(authorId: string, clientId: string): Promise<Post | null>;
  createPost(authorId: string, input?: PostInput): Promise<{ id: string }>;
  createAndPublishPost(authorId: string, input: PostInput): Promise<{ id: string; slug: string }>;
  updatePost(postId: string, authorId: string, data: PostInput): Promise<void>;
  saveAndPublishPost(postId: string, authorId: string, data: PostInput): Promise<{ slug: string }>;
  publishPost(postId: string, authorId: string): Promise<{ slug: string }>;
  unpublishPost(postId: string, authorId: string): Promise<{ slug: string }>;
  schedulePost(postId: string, authorId: string, publishAt: string): Promise<{ slug: string }>;
  /**
   * Tombstones the row. `updatedAt` is the stamp the tombstone carries when the
   * delete took effect — null when it was already gone or a newer write won —
   * and it is the token the undo hands back (#1518).
   */
  deletePost(
    postId: string,
    authorId: string,
    updatedAt?: string
  ): Promise<{ slug: string | null; updatedAt: string | null }>;
  restorePost(authorId: string, snapshot: RestorePostSnapshot): Promise<{ slug: string }>;
  setPostFeatured(postId: string, authorId: string, featured: boolean): Promise<void>;
  bulkActionPosts(
    postIds: string[],
    authorId: string,
    action: 'publish' | 'unpublish' | 'delete'
  ): Promise<{ affected: number; slugs: string[] }>;
  /**
   * The author's pinned published post, if any. The member profile prepends it
   * so a pin survives the first page's keyset cursor.
   */
  getFeaturedPublishedByAuthor(authorId: string): Promise<PostSummary | null>;
  /**
   * Splits a bulk-publish selection into the owned posts that still have to
   * transition and the owned posts that are already published. Ids the caller
   * does not own, and tombstones, appear in neither list.
   */
  resolveBulkPublishTargets(
    postIds: string[],
    authorId: string
  ): Promise<{ transitionIds: string[]; alreadyPublishedIds: string[] }>;
  /**
   * How many of the selected owned posts currently sit in `status`. The bulk
   * unpublish charges one drafts slot per row that leaves `published`, and the
   * selection length is not that number: a draft is a no-op and a scheduled
   * row already holds a drafts slot (#603).
   */
  countPostsInStatus(postIds: string[], authorId: string, status: PostStatus): Promise<number>;
  bulkSetPostCategories(postIds: string[], authorId: string, categoryId: string): Promise<void>;
  listCategoriesByAuthor(authorId: string): Promise<PostCategory[]>;
  createCategory(authorId: string, name: string, slug: string): Promise<PostCategory>;
  deleteCategory(categoryId: string, authorId: string): Promise<void>;
  getPostCategories(postId: string): Promise<PostCategory[]>;
  setPostCategories(postId: string, authorId: string, categoryIds: string[]): Promise<void>;
  getPublishedPostTags(postId: string): Promise<PostTag[]>;
  listTagsByAuthor(authorId: string): Promise<PostTag[]>;
  createTag(authorId: string, name: string, slug: string): Promise<PostTag>;
  deleteTag(tagId: string, authorId: string): Promise<void>;
  getPostTags(postId: string): Promise<PostTag[]>;
  getPostTagsByPostIds(postIds: string[]): Promise<Record<string, PostTag[]>>;
  setPostTags(postId: string, authorId: string, tagIds: string[]): Promise<void>;
}
