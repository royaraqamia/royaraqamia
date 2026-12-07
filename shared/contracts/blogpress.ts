import { z } from 'zod';
import { PostSummarySchema } from '@/shared/contracts/community';

export type PostStatus = 'draft' | 'published' | 'scheduled';

/** The Realtime topic and payload of a post's comment field (ADR 0250). */
export const COMMENT_PRESENCE_TOPIC_PREFIX = 'comment-presence:';
export const COMMENT_PRESENCE_EVENT = 'presence';
export type CommentPresenceSignal = 'typing' | 'stop';

export interface CommentPresenceEvent {
  postId: string;
  userId: string;
  state: CommentPresenceSignal;
}

export function commentPresenceTopic(postId: string): string {
  return `${COMMENT_PRESENCE_TOPIC_PREFIX}${postId}`;
}

/** Drop the caller's own and malformed signals before they reach the indicator. */
export function commentPresenceEventOf(
  payload: Record<string, unknown>,
  selfId: string
): CommentPresenceEvent | null {
  const { postId, userId, state } = payload;
  if (
    typeof postId !== 'string' ||
    typeof userId !== 'string' ||
    userId === selfId ||
    (state !== 'typing' && state !== 'stop')
  ) {
    return null;
  }
  return { postId, userId, state };
}

/** A keystroke is announced at once, then at most once per window. */
export const COMMENT_TYPING_THROTTLE_MS = 4_000;
/** A tab that closes mid-sentence cannot leave an indicator pinned on screen. */
export const COMMENT_TYPING_TIMEOUT_MS = 5_000;

/**
 * The artifact a draft was created from (#1952): a note the member wrote or an
 * answer نور wrote for them. A hand-written post has no kind.
 */
export type PostSourceKind = 'note' | 'answer';

export interface Post {
  id: string;
  author_id: string;
  /** Client-minted identity for the offline write contract (ADR-0029). */
  client_id?: string | null;
  /** Tombstone marker; a deleted draft stays as a row and reads filter it out. */
  deleted_at?: string | null;
  slug: string;
  content: string | null;
  /** Where the draft came from, for the supply review. Null is hand-written. */
  source_kind?: PostSourceKind | null;
  source_ref?: string | null;
  status: PostStatus;
  cover_image: string | null;
  meta_title: string | null;
  meta_desc: string | null;
  published_at: string | null;
  publish_at: string | null;
  view_count: number;
  featured: boolean;
  community_visible: boolean;
  reading_time_minutes: number;
  created_at: string;
  updated_at: string;
}

/** Public publisher identity shown on feed cards — no private columns (e.g. email). */
export interface PostAuthorSummary {
  username: string;
  name: string | null;
  avatar_url: string | null;
}

/** Feed-card projection: the post body plus its public publisher. */
export type PostSummary = Post & {
  author?: PostAuthorSummary | null;
};

export interface PostCategory {
  id: string;
  name: string;
  slug: string;
}

export interface PostTag {
  id: string;
  name: string;
  slug: string;
}

export interface PostAuthor {
  username: string;
  name: string | null;
  avatar_url: string | null;
  bio: string | null;
}

/**
 * The full owned snapshot the client pull reconciles with (ADR-0060),
 * tombstone-inclusive: a delete made on another device is a `deleted_at` row,
 * so a snapshot that filtered it would resurrect the draft here.
 */
export interface BlogpressSyncSnapshot {
  posts: Post[];
}

/**
 * `GET /api/community/sync`, as the app decodes it (#952).
 *
 * The site's pull reads the same route; the app holds the rows it paints from
 * this body, so the shape it holds them from is a schema rather than a retyped
 * Kotlin class. The post projection is the feed's own (`PostSummarySchema`),
 * tombstones included, so a delete made on another device lands in the app's
 * store instead of looking like a row that never existed.
 */
export const BlogpressSyncSnapshotSchema = z.object({
  posts: z.array(PostSummarySchema),
});

export type BlogpressSyncSnapshotBody = z.infer<typeof BlogpressSyncSnapshotSchema>;

/**
 * The delete an Outbox replay sends (#952): the row and the logical write time,
 * so the tombstone keeps write order (ADR-0029). An online delete sends nothing
 * and the server stamps it with its own clock.
 */
export const BlogpressDeleteSchema = z.object({
  id: z.string(),
  updatedAt: z.string(),
});

export type BlogpressDelete = z.infer<typeof BlogpressDeleteSchema>;

/**
 * The editor's autosave as the Outbox replays it (#954).
 *
 * The editor owns five fields and the logical write time; everything else on the
 * row — status, the publication dates, the counters and the pins — is
 * server-owned and every transition to it has a route of its own. The server
 * accepts this body as a `PATCH /api/community/posts/{id}`, through the same
 * `PostSchema` the site's editor sends, so the app cannot queue a field the
 * site has stopped accepting.
 *
 * `updatedAt` is what keeps write order (ADR-0029): a replay older than the
 * stored row loses at the server instead of overwriting a newer draft.
 */
export const BlogpressPostSaveSchema = z.object({
  id: z.string().uuid('معرِّف منشور غير صالح'),
  clientId: z.string().uuid('معرِّف منشور غير صالح'),
  slug: z
    .string()
    .min(1, 'الرَّابط مطلوب')
    .regex(/^[\w\u0600-\u06FF-]+$/, 'الرَّابط يجب أن يحتوي على أحرف وأرقام وشرطات فقط'),
  content: z.string(),
  cover_image: z.string(),
  meta_title: z.string(),
  meta_desc: z.string(),
  updatedAt: z.string(),
});

export type BlogpressPostSave = z.infer<typeof BlogpressPostSaveSchema>;

/**
 * Which tombstone an undo revives — never the post's body (#1518).
 *
 * The row the delete tombstoned still holds its content, its metadata and its
 * tags, so the revive has nothing to copy back: it clears `deleted_at` and keeps
 * every other column the row already has. A request that carried the body
 * instead could only overwrite the newer text another device synced between the
 * page's last read and the undo.
 *
 * `updatedAt` is the token the delete answered with. When it is sent it must
 * match the tombstone's stamp, so an undo whose row has moved on is refused
 * rather than applied to a post the member is no longer looking at. `id` is the
 * precise handle and `slug` the older one: at least one of them is required, and
 * neither reaches another account's row.
 */
export const RestorePostSnapshotSchema = z.object({
  id: z.string().uuid('معرِّف منشور غير صالح').optional(),
  slug: z.string().min(1).optional(),
  updatedAt: z.string().datetime().optional(),
});

export type RestorePostSnapshot = z.infer<typeof RestorePostSnapshotSchema>;

export interface PublishedPostsResult {
  posts: PostSummary[];
  totalPages: number;
}

/** Keyset (cursor) page of the public feed: `nextCursor` is null on the last page. */
export interface PublishedFeedResult {
  posts: PostSummary[];
  nextCursor: string | null;
}

/** Lightweight projection used to build the XML sitemap, one entry per published post. */
export interface PostSitemapEntry {
  slug: string;
  updated_at: string | null;
}
