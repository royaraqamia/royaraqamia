import * as Sentry from '@sentry/nextjs';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { NO_STORE, publicEdgeCache } from '@/backend/transport/cache-policy';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import type { SessionIdentity } from '@/backend/transport/authenticated-handler';
import { identity } from '@/backend/config/identity';
import { createPostEngagementService, recordCommunityPostView } from '@/backend/config/community';
import { PostEngagementRefusedError } from '@/backend/services/blogpress/post-engagement-service';
import {
  CommentIdSchema,
  CreateCommentInputSchema,
  LikePostInputSchema,
  MemberFollowStatesRequestSchema,
  MemberPresenceRequestSchema,
  POST_COMMENTS_PAGE_SIZE,
  PostCommentsResponseSchema,
  PostEngagementRequestSchema,
  PostSlugSchema,
  UpdateCommentInputSchema,
} from '@/shared/contracts/community';
import {
  isMemberCursor,
  loadCommunityMember,
  loadCommunityMemberPage,
  loadCommunityPost,
  loadCommunityPresence,
} from '@/backend/loaders/community';
import { createFollowsService } from '@/backend/config/follows';
import { CommunityPostViewRateLimitError } from '@/backend/services/blogpress/community-view-recorder';
import { ReportCommentInputSchema } from '@/shared/contracts/comment-reports';
import { isRepositoryError } from '@/backend/shared/repository-error';
import { UsernameSchema } from '@/shared/contracts/users';

export async function recordPostView(slug: string, ip: string): Promise<HttpResult> {
  const parsed = PostSlugSchema.safeParse(slug);
  if (!parsed.success) {
    return jsonResult(400, { success: false, error: 'رابط منشور غير صالح.' });
  }

  try {
    await recordCommunityPostView(parsed.data, ip);
    return jsonResult(200, { success: true });
  } catch (error) {
    if (error instanceof CommunityPostViewRateLimitError) {
      return jsonResult(429, { success: false, error: error.message });
    }
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return jsonResult(500, { success: false, error: 'تعذر تسجيل الزيارة.' });
  }
}

/**
 * One published post, on the route the app's post screen reads (#922).
 *
 * The page reads the same loader through the server component; this is that read
 * as a body, so the app decodes the post, its public publisher and its tags
 * instead of asking for a narrower projection of the same row. A slug the loader
 * has no published post for is the page's `notFound()`, answered here as `404`
 * with the same sentence the app draws.
 */
export async function getCommunityPost(slug: string): Promise<HttpResult> {
  const parsed = PostSlugSchema.safeParse(slug);
  if (!parsed.success) {
    return jsonResult(404, { error: 'المنشور غير موجود.' }, { headers: NO_STORE });
  }

  try {
    const loaded = await loadCommunityPost(parsed.data);
    if (!loaded) {
      return jsonResult(404, { error: 'المنشور غير موجود.' }, { headers: NO_STORE });
    }

    const { post, author, postTags } = loaded;
    return jsonResult(
      200,
      {
        post: {
          ...post,
          author: author
            ? {
                username: author.username,
                name: author.name,
                avatar_url: author.avatar_url,
              }
            : null,
        },
        postTags,
      },
      { headers: publicEdgeCache(300) }
    );
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return jsonResult(500, { error: 'تعذَّر تحميل المنشور.' }, { headers: NO_STORE });
  }
}

/** A handle may arrive percent-encoded (Arabic handles are), so accept both. */
function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * One public member profile and their first page of posts (#927).
 *
 * The page reads the same loader in its server component; this is that read as a
 * body, so the app draws the member's header and their published posts instead of
 * a narrower projection of the same rows. A handle the loader refuses — unknown
 * or hidden (ADR-0127) — is the page's `notFound()`, answered here as `404` with
 * the same sentence the app draws.
 */
export async function getCommunityMember(username: string): Promise<HttpResult> {
  const parsed = UsernameSchema.safeParse(decodeHandle(username));
  if (!parsed.success) {
    return jsonResult(404, { error: 'الملف غير موجود.' }, { headers: NO_STORE });
  }

  try {
    const page = await loadCommunityMember(parsed.data);
    if (!page) {
      return jsonResult(404, { error: 'الملف غير موجود.' }, { headers: NO_STORE });
    }

    const { member, posts, nextCursor } = page;
    // The two numbers are public (an aggregate over the follow graph), so the
    // profile body carries them: the page renders the same read, and the app
    // target's document paints the header without a second request (#2506).
    const counts = await createFollowsService().countsOf(member.id);

    return jsonResult(
      200,
      {
        member: {
          id: member.id,
          username: member.username,
          name: member.name,
          avatar_url: member.avatar_url,
          bio: member.bio,
          verified: member.verified,
          last_seen_at: member.last_seen_at ?? null,
          gender: member.gender ?? null,
        },
        posts,
        nextCursor,
        counts,
      },
      { headers: publicEdgeCache(60) }
    );
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return jsonResult(500, { error: 'تعذَّر تحميل الملف.' }, { headers: NO_STORE });
  }
}

/**
 * The engagement numbers for one page of cards or one post (#1573).
 *
 * `no-store`: `liked` is about the caller, so the answer cannot sit in the shared
 * document the feed is cached as. The counts themselves are public, and the
 * second read is batched over the same ids, so a page of nine cards costs two
 * reads rather than eighteen.
 */
export async function getPostEngagement(rawBody: unknown): Promise<HttpResult> {
  const parsed = PostEngagementRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResult(
      400,
      { success: false, error: parsed.error.issues[0]?.message ?? 'طلب غير صالح.' },
      { headers: NO_STORE }
    );
  }

  try {
    const { user } = await identity.resolveOptional();
    const states = await createPostEngagementService().statesFor(
      user?.id ?? null,
      parsed.data.postIds
    );

    return jsonResult(
      200,
      { items: parsed.data.postIds.map((id) => states[id]) },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return jsonResult(500, { error: 'تعذَّر تحميل التفاعل.' }, { headers: NO_STORE });
  }
}

/**
 * The failure body each write answers when the seam's door has already passed.
 * The guard moved to the route (#2470); the sentence stays next to the write.
 */
export const COMMUNITY_FAILURES = {
  like: { whenFailed: { success: false, error: 'تعذَّر تحديث الإعجاب.' } },
  comment: { whenFailed: { success: false, error: 'تعذَّر نشر التعليق.' } },
  editComment: { whenFailed: { success: false, error: 'تعذَّر تعديل التعليق.' } },
  removeComment: { whenFailed: { success: false, error: 'تعذَّر حذف التعليق.' } },
  reportComment: { whenFailed: { success: false, error: 'تعذَّر إرسال الإبلاغ.' } },
} as const;

/** One member's like, set to the state it asked for rather than toggled. */
export async function setPostLike(
  identity: SessionIdentity,
  slug: string,
  rawBody: unknown
): Promise<HttpResult> {
  const parsedSlug = PostSlugSchema.safeParse(slug);
  const parsed = LikePostInputSchema.safeParse(rawBody);
  if (!parsedSlug.success || !parsed.success) {
    return jsonResult(400, { success: false, error: 'طلب غير صالح.' }, { headers: NO_STORE });
  }

  const { userId } = identity;
  try {
    const result = await createPostEngagementService().setLike(
      userId,
      parsedSlug.data,
      parsed.data.liked
    );
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure();
  }
}

/** One keyset page of a post's thread; public, so a reader need not sign in. */
export async function getPostComments(slug: string, cursor: string | null): Promise<HttpResult> {
  const parsed = PostSlugSchema.safeParse(slug);
  if (!parsed.success) {
    return jsonResult(404, { error: 'المنشور غير موجود.' }, { headers: NO_STORE });
  }

  try {
    const { user } = await getOptionalUser();
    const page = await createPostEngagementService().thread(
      parsed.data,
      cursor,
      POST_COMMENTS_PAGE_SIZE,
      user?.id ?? null
    );
    // A shape guard on the way out: the page and the app both decode this body,
    // and a field that silently disappeared would be a blank row, not a failure.
    const body = PostCommentsResponseSchema.parse(page);
    return jsonResult(200, body, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure('تعذَّر تحميل التعليقات.');
  }
}

export async function createPostComment(
  identity: SessionIdentity,
  slug: string,
  rawBody: unknown
): Promise<HttpResult> {
  const parsedSlug = PostSlugSchema.safeParse(slug);
  const parsed = CreateCommentInputSchema.safeParse(rawBody);
  if (!parsedSlug.success || !parsed.success) {
    return jsonResult(
      400,
      {
        success: false,
        error: parsed.success ? 'رابط منشور غير صالح.' : parsed.error.issues[0]?.message,
      },
      { headers: NO_STORE }
    );
  }

  const { userId } = identity;
  try {
    const result = await createPostEngagementService().comment(
      userId,
      parsedSlug.data,
      parsed.data.body
    );
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure('تعذَّر نشر التعليق.');
  }
}

export async function editPostComment(
  identity: SessionIdentity,
  id: string,
  rawBody: unknown
): Promise<HttpResult> {
  const parsedId = CommentIdSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResult(404, { success: false, error: 'التعليق غير موجود.' }, { headers: NO_STORE });
  }

  const parsed = UpdateCommentInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonResult(
      400,
      { success: false, error: parsed.error.issues[0]?.message ?? 'طلب غير صالح.' },
      { headers: NO_STORE }
    );
  }

  const { userId } = identity;
  try {
    const result = await createPostEngagementService().editComment(
      userId,
      parsedId.data,
      parsed.data.body
    );
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure('تعذَّر تعديل التعليق.');
  }
}

export async function removePostComment(
  identity: SessionIdentity,
  id: string
): Promise<HttpResult> {
  const parsedId = CommentIdSchema.safeParse(id);
  if (!parsedId.success) {
    return jsonResult(404, { success: false, error: 'التعليق غير موجود.' }, { headers: NO_STORE });
  }

  const { userId } = identity;
  try {
    const result = await createPostEngagementService().deleteComment(userId, parsedId.data);
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure('تعذَّر حذف التعليق.');
  }
}

/** File a report; the snapshot and the dedupe both belong to the database. */
export async function reportPostComment(
  identity: SessionIdentity,
  id: string,
  rawBody: unknown
): Promise<HttpResult> {
  const parsedId = CommentIdSchema.safeParse(id);
  const parsed = ReportCommentInputSchema.safeParse(rawBody);
  if (!parsedId.success || !parsed.success) {
    return jsonResult(
      400,
      { success: false, error: parsed.success ? 'معرِّف تعليق غير صالح.' : 'سبب الإبلاغ غير صالح.' },
      { headers: NO_STORE }
    );
  }

  const { userId } = identity;
  try {
    const result = await createPostEngagementService().reportComment(
      userId,
      parsedId.data,
      parsed.data.reason
    );
    return jsonResult(200, { success: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    return engagementFailure(error) ?? unexpectedEngagementFailure('تعذَّر إرسال الإبلاغ.');
  }
}

/**
 * The next page of the visible directory, read at click time so the public hub
 * stays a cached document. The viewer's follow states ride with the rows: a
 * control drawn from the first page's snapshot must not guess at the new ones.
 */
export async function listMemberPage(cursor: string | null): Promise<HttpResult> {
  // No cursor is the first page, which is what the bundled hub and picker read;
  // a supplied cursor still has to be one of our opaque keyset cursors.
  if (cursor !== null && !isMemberCursor(cursor)) {
    return jsonResult(
      400,
      { success: false, error: 'معرِّف الصفحة غير صالح.' },
      { headers: NO_STORE }
    );
  }

  try {
    const page = await loadCommunityMemberPage(cursor);
    const { user } = await getOptionalUser();
    const states = user
      ? await createFollowsService().statesFor(
          user.id,
          page.members.map((member) => member.id)
        )
      : null;
    return jsonResult(200, { success: true, ...page, states }, { headers: NO_STORE });
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return unexpectedEngagementFailure('تعذَّر تحميل المزيد من الأعضاء.');
  }
}

/**
 * The cached hub's first roster page has no viewer attached, so the browser asks
 * for that page's states once after the session settles. Same service and same
 * `no-store` answer as the load-more page: a control drawn from a public snapshot
 * must not be guessed, and it must never be cached for another visitor.
 */
export async function listMemberFollowStates(memberIds: unknown): Promise<HttpResult> {
  const parsed = MemberFollowStatesRequestSchema.safeParse({ memberIds });
  if (!parsed.success) {
    return jsonResult(
      400,
      { success: false, error: 'معرِّف الأعضاء غير صالح.' },
      { headers: NO_STORE }
    );
  }

  try {
    const { user } = await getOptionalUser();
    const states = user
      ? await createFollowsService().statesFor(user.id, parsed.data.memberIds)
      : {};
    return jsonResult(200, { success: true, states }, { headers: NO_STORE });
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return unexpectedEngagementFailure('تعذَّر تحميل حالات المتابعة.');
  }
}

/**
 * The cached roster's missing live half (ADR 0262). Same shape as the states
 * read: one batched question about the visible page, a `no-store` answer, and a
 * guest answered without a service call. The window is `ONLINE_WINDOW_MS`, the
 * same predicate the profile, the chat list and the thread header use.
 */
export async function listMemberPresence(memberIds: unknown): Promise<HttpResult> {
  const parsed = MemberPresenceRequestSchema.safeParse({ memberIds });
  if (!parsed.success) {
    return jsonResult(
      400,
      { success: false, error: 'معرِّف الأعضاء غير صالح.' },
      { headers: NO_STORE }
    );
  }

  try {
    const { user } = await getOptionalUser();
    const online = user ? await loadCommunityPresence(parsed.data.memberIds) : {};
    return jsonResult(200, { success: true, online }, { headers: NO_STORE });
  } catch (error) {
    if (!isRepositoryError(error)) Sentry.captureException(error);
    return unexpectedEngagementFailure('تعذَّر تحميل حالة الأعضاء.');
  }
}

/** A refusal the member can act on keeps its own sentence and status. */
function engagementFailure(error: unknown): HttpResult | null {
  if (error instanceof PostEngagementRefusedError) {
    return jsonResult(
      error.status,
      { success: false, error: error.message },
      { headers: NO_STORE }
    );
  }
  if (!isRepositoryError(error)) Sentry.captureException(error);
  return null;
}

function unexpectedEngagementFailure(message = 'تعذَّر تنفيذ الطلب.'): HttpResult {
  return jsonResult(500, { success: false, error: message }, { headers: NO_STORE });
}
