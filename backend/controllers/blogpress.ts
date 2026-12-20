import {
  createBlogpressMediaService,
  createBlogpressPostsModule,
} from '@/backend/config/blogpress';
import { createArtifactPostService } from '@/backend/config/community';
import { createPlanGate } from '@/backend/config/plans';
import { errorResult, errorResultAt } from '@/backend/middleware/http';
import { OWNED_ITEMS } from '@/shared/contracts/plans';
import {
  ArtifactPostDraftSchema,
  PostSchema,
  BulkPostsActionSchema,
  SchedulePostSchema,
  type PostInput,
} from '@/shared/contracts/community';
import { RestorePostSnapshotSchema, type Post } from '@/shared/contracts/blogpress';
import {
  jsonResult,
  type HttpResult,
  type RevalidationHint,
} from '@/backend/transport/http-result';
import { isSameOrigin } from '@/backend/transport/http';
import {
  mapHandlerError,
  messageError,
  type SessionIdentity,
} from '@/backend/transport/authenticated-handler';
import { forbidden } from '@/backend/transport/refusal';
import { decodeSyncCursor, type SyncCursor } from '@/backend/shared/sync-page';
import { COMMUNITY_MUTATION_TAGS } from '@/backend/shared/community-cache-tags';

/**
 * The failure mapping each write answers with. The guard moved to the seam
 * (#2470); the sentence a refused or failed write answers stays next to the
 * function that can fail, and `mapHandlerError` applies it.
 */
export const BLOGPRESS_FAILURES = {
  sync: { mapError: messageError(500, 'فشل مزامنة المنشورات') },
  write: { mapError: errorResult },
  delete: { mapError: messageError(500, 'فشل حذف المنشور') },
  restore: { mapError: errorResultAt(500, 'فشل استرجاع المنشور') },
  unpublish: { mapError: errorResultAt(500, 'فشل إلغاء النَّشر') },
  schedule: { mapError: messageError(500, 'فشل جدولة المنشور') },
  featured: { mapError: messageError(500, 'فشل تحديث تثبيت المنشور') },
  bulk: { mapError: errorResultAt(500, 'فشل تنفيذ الإجراء على المنشورات') },
} as const;

function postRevalidation(slug: string): RevalidationHint[] {
  return [{ path: `/community/${slug}` }, { path: '/community' }];
}

function publishRevalidation(slug: string): RevalidationHint[] {
  return [...postRevalidation(slug), { path: '/sitemap.xml' }];
}

/** A post write owns the objects it stops referencing (issue #1691). */
async function removeOrphanedImages(
  media: ReturnType<typeof createBlogpressMediaService>,
  before: Pick<Post, 'content' | 'cover_image'> | null,
  next: { content?: string | null; coverImage?: string | null } | null,
  userId: string
): Promise<void> {
  if (!before) return;
  await media.deleteOrphanedImages(
    { content: before.content, coverImage: before.cover_image },
    next
      ? {
          content: next.content ?? before.content,
          coverImage: next.coverImage ?? before.cover_image,
        }
      : null,
    userId
  );
}

/**
 * The BlogPress sync endpoint (ADR-0060, #2630): one bounded keyset page of
 * the owned snapshot for the client pull, including tombstones so another
 * device's delete lands here. The route's member door answers 401 without a
 * session; the pull's callers listen for that on the next open. A cursor older
 * than tombstone retention answers `resetRequired` so the client re-snapshots.
 */
export async function syncBlogpress(
  identity: SessionIdentity,
  query: URLSearchParams = new URLSearchParams()
): Promise<HttpResult> {
  let cursor: SyncCursor;
  try {
    cursor = decodeSyncCursor(query.get('since'));
  } catch {
    return jsonResult(400, { success: false, error: 'تاريخ المزامنة غير صالح.' });
  }

  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { repository } = createBlogpressPostsModule(supabase);
    const page = await repository.listPostsByAuthorIncludingDeleted(userId, cursor);
    return jsonResult(200, page);
  }, BLOGPRESS_FAILURES.sync);
}

/**
 * The caller's own unpublished rows, drawn beside their published posts.
 *
 * A profile used to read these in its server render, because it was rendered
 * for one viewer. The document is public now (ADR-0255's 2026-12-13
 * amendment), so the owner's drafts leave it and are read by the device that
 * owns them - a cached profile that carries them is a cached profile another
 * account on the same browser could be shown.
 *
 * The read is kept narrow on purpose: the sync snapshot the editor pulls
 * carries every post body, which is the right trade for an editor and the
 * wrong one for a header that draws at most a handful of rows.
 */
export async function listOwnUnpublishedPosts(identity: SessionIdentity): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { repository } = createBlogpressPostsModule(supabase);
    const rows = await repository.listPostsByAuthor(userId);
    const posts = rows
      .filter((post) => post.status === 'draft' || post.status === 'scheduled')
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return jsonResult(200, { posts });
  }, BLOGPRESS_FAILURES.sync);
}

export async function createPost(
  identity: SessionIdentity,
  body?: Record<string, unknown> | null
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    // An offline replay sends the draft it minted locally; an online "new post"
    // sends nothing and the server mints the id (ADR-0029).
    let input: PostInput | undefined;
    if (body && Object.keys(body).length > 0) {
      const validated = PostSchema.safeParse(body);
      if (!validated.success) {
        return jsonResult(200, { errors: validated.error.flatten().fieldErrors });
      }
      input = validated.data;
    }
    const { posts, repository } = createBlogpressPostsModule(supabase);
    const plan = createPlanGate();

    // A draft takes a draft slot; a post that arrives already published takes
    // a published slot in the same request (#527). The composer sends the
    // fields and `status: 'published'`, so it never needs a spare draft slot
    // and a refused publish writes nothing.
    if (input?.status === 'published') {
      await plan.cap(userId, OWNED_ITEMS.communityPublished);
      const { id, slug } = await posts.createAndPublishPost(userId, input);
      return jsonResult(
        200,
        { id, slug },
        { revalidate: publishRevalidation(slug), tags: COMMUNITY_MUTATION_TAGS }
      );
    }

    // A draft replay whose row is still live already holds its slot; only a
    // first write or a tombstone revival checks the cap (ADR-0075).
    const replayKey = input?.clientId ?? input?.id;
    const replayed = replayKey ? await repository.getPostByClientId(userId, replayKey) : null;
    if (!replayed || replayed.deleted_at) {
      await plan.cap(userId, OWNED_ITEMS.communityDrafts);
    }
    const { id } = await repository.createPost(userId, input);
    return jsonResult(200, { id });
  }, BLOGPRESS_FAILURES.write);
}

/**
 * «انشر في المجتمع»: a note or an assistant answer becomes a post draft (#1952).
 *
 * The body is the server's read of the artifact, never the request's: this door
 * cannot be used to publish arbitrary text under the member's byline, and the
 * draft records where it came from so the supply review can tell it from a
 * hand-written post. The one confirmation the member saw belongs to the client;
 * this write is the tier-2 action it confirmed.
 */
export async function createPostFromArtifact(
  identity: SessionIdentity,
  body: Record<string, unknown> | null
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = ArtifactPostDraftSchema.safeParse(body);
    if (!validated.success) {
      return jsonResult(400, { error: 'بيانات المادَّة غير صالحة' });
    }

    // A draft takes a draft slot, the same allowance the composer pays. The
    // gate answers 402 before the write, and the database re-checks under its
    // own lock so a race cannot take a second slot.
    await createPlanGate().cap(userId, OWNED_ITEMS.communityDrafts);

    const draft = await createArtifactPostService(supabase).createDraft(
      userId,
      validated.data.kind,
      validated.data.id
    );
    return jsonResult(200, draft);
  }, BLOGPRESS_FAILURES.write);
}

export async function updatePost(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = PostSchema.safeParse(body);

    if (!validated.success) {
      return jsonResult(200, { errors: validated.error.flatten().fieldErrors });
    }

    const { repository } = createBlogpressPostsModule(supabase);
    const before = await repository.getPostForUser(id, userId);
    await repository.updatePost(id, userId, validated.data);
    await removeOrphanedImages(
      createBlogpressMediaService(supabase),
      before,
      { content: validated.data.content, coverImage: validated.data.cover_image },
      userId
    );

    return jsonResult(
      200,
      { message: 'تمَّ حفظ المنشور' },
      {
        revalidate: [...postRevalidation(validated.data.slug), { path: `/blogpress/editor/${id}` }],
        tags: COMMUNITY_MUTATION_TAGS,
      }
    );
  }, BLOGPRESS_FAILURES.write);
}

export async function deletePost(
  identity: SessionIdentity,
  id: string,
  body?: Record<string, unknown> | null
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { repository } = createBlogpressPostsModule(supabase);
    // The Outbox delete intent carries the logical write time so the
    // tombstone keeps write order (ADR-0029); an online delete has none and
    // the repository stamps it with now.
    const updatedAt = typeof body?.updatedAt === 'string' ? body.updatedAt : undefined;
    const before = await repository.getPostForUser(id, userId);
    const { slug, updatedAt: stamped } = await repository.deletePost(id, userId, updatedAt);
    await removeOrphanedImages(createBlogpressMediaService(supabase), before, null, userId);

    return jsonResult(
      200,
      // The stamp the tombstone carries is the token the undo hands back
      // (#1518): the client needs no copy of the body to send with it, and a
      // restore that finds the row moved on can refuse instead of overwriting.
      { success: true, updatedAt: stamped },
      {
        // A replay of an already-tombstoned row resolves without a slug;
        // there is nothing left to revalidate then.
        revalidate: slug ? postRevalidation(slug) : [],
        tags: COMMUNITY_MUTATION_TAGS,
      }
    );
  }, BLOGPRESS_FAILURES.delete);
}

export async function restorePost(
  identity: SessionIdentity,
  body: Record<string, unknown>
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = RestorePostSnapshotSchema.safeParse(body);
    if (!validated.success) {
      return jsonResult(400, { error: 'بيانات استرجاع المنشور غير صالحة' });
    }

    const { posts } = createBlogpressPostsModule(supabase);
    const { slug } = await posts.restorePost(userId, validated.data);

    return jsonResult(
      200,
      { success: true, slug },
      {
        revalidate: postRevalidation(slug),
        tags: COMMUNITY_MUTATION_TAGS,
      }
    );
  }, BLOGPRESS_FAILURES.restore);
}

export async function publishPost(identity: SessionIdentity, id: string): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { posts, repository } = createBlogpressPostsModule(supabase);
    const plan = createPlanGate();

    // An already-published post holds its slot, so re-publishing it (a
    // double-click, a retry after a timeout, an older client) takes no new one
    // and must not meet the cap. The RPC counts only the rows that are not
    // already published; this pre-check mirrors that (#642).
    const published = await repository.countPostsInStatus([id], userId, 'published');
    if (published === 0) await plan.cap(userId, OWNED_ITEMS.communityPublished);

    const { slug } = await posts.publishPost(id, userId);

    return jsonResult(
      200,
      { success: true },
      { revalidate: publishRevalidation(slug), tags: COMMUNITY_MUTATION_TAGS }
    );
  }, BLOGPRESS_FAILURES.write);
}

export async function unpublishPost(identity: SessionIdentity, id: string): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { repository } = createBlogpressPostsModule(supabase);
    const plan = createPlanGate();

    // Coming back from published takes a drafts slot, the same move
    // `schedule_post` charges the other way round (#603). A draft or scheduled
    // post already holds one, so only a published row is measured. The RPC
    // re-checks under its own lock: this is the 402 nudge, not the
    // enforcement point.
    const published = await repository.countPostsInStatus([id], userId, 'published');
    if (published > 0) await plan.cap(userId, OWNED_ITEMS.communityDrafts, published);

    const { slug } = await repository.unpublishPost(id, userId);

    return jsonResult(
      200,
      { success: true },
      { revalidate: publishRevalidation(slug), tags: COMMUNITY_MUTATION_TAGS }
    );
  }, BLOGPRESS_FAILURES.unpublish);
}

export async function schedulePost(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = SchedulePostSchema.safeParse(body);
    if (!validated.success) return jsonResult(400, { error: 'تاريخ الجدولة غير صالح' });

    const { repository } = createBlogpressPostsModule(supabase);
    const { slug } = await repository.schedulePost(id, userId, validated.data.publish_at);

    return jsonResult(
      200,
      { success: true },
      {
        revalidate: postRevalidation(slug),
        tags: COMMUNITY_MUTATION_TAGS,
      }
    );
  }, BLOGPRESS_FAILURES.schedule);
}

export async function setPostFeatured(
  identity: SessionIdentity,
  id: string,
  featured: boolean
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const { repository } = createBlogpressPostsModule(supabase);
    await repository.setPostFeatured(id, userId, featured);
    return jsonResult(200, { success: true }, { revalidate: [{ path: '/community' }] });
  }, BLOGPRESS_FAILURES.featured);
}

export async function bulkPostsAction(
  identity: SessionIdentity,
  body: Record<string, unknown>
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = BulkPostsActionSchema.safeParse(body);
    if (!validated.success) {
      return jsonResult(400, { error: 'بيانات الإجراء غير صالحة' });
    }

    const { action, postIds } = validated.data;
    const { posts, repository } = createBlogpressPostsModule(supabase);
    const plan = createPlanGate();

    let targets = postIds;

    if (action === 'publish') {
      const { transitionIds } = await repository.resolveBulkPublishTargets(postIds, userId);
      if (transitionIds.length === 0) {
        return jsonResult(
          200,
          { success: true, affected: 0 },
          { revalidate: [], tags: COMMUNITY_MUTATION_TAGS }
        );
      }
      targets = transitionIds;
      await plan.cap(userId, OWNED_ITEMS.communityPublished, targets.length);
    }

    if (action === 'unpublish') {
      // Only the rows that actually leave `published` take a drafts slot: a
      // draft is a no-op and a scheduled post already holds one (#603). The
      // RPC enforces the same count; this pre-check is what turns a refusal
      // into a 402 instead of a 500.
      const published = await repository.countPostsInStatus(postIds, userId, 'published');
      if (published > 0) await plan.cap(userId, OWNED_ITEMS.communityDrafts, published);
    }

    const { affected, slugs } = await posts.bulkActionPosts(targets, userId, action);

    if (action === 'publish' || action === 'unpublish') {
      return jsonResult(
        200,
        { success: true, affected },
        {
          revalidate: slugs.flatMap((slug) => publishRevalidation(slug)),
          tags: COMMUNITY_MUTATION_TAGS,
        }
      );
    }

    return jsonResult(
      200,
      { success: true, affected },
      {
        revalidate: slugs.flatMap((slug) => postRevalidation(slug)),
        tags: COMMUNITY_MUTATION_TAGS,
      }
    );
  }, BLOGPRESS_FAILURES.bulk);
}

export async function saveAndPublishPost(
  identity: SessionIdentity,
  id: string,
  body: Record<string, unknown>
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    const validated = PostSchema.safeParse(body);

    if (!validated.success) {
      return jsonResult(200, { errors: validated.error.flatten().fieldErrors });
    }

    const { posts, repository } = createBlogpressPostsModule(supabase);
    const plan = createPlanGate();

    // Same as `publishPost`: saving an already-published post again takes no
    // new published slot, so only a draft or scheduled row is measured (#642).
    const published = await repository.countPostsInStatus([id], userId, 'published');
    if (published === 0) await plan.cap(userId, OWNED_ITEMS.communityPublished);

    const before = await repository.getPostForUser(id, userId);
    const { slug } = await posts.saveAndPublishPost(id, userId, validated.data);
    await removeOrphanedImages(
      createBlogpressMediaService(supabase),
      before,
      { content: validated.data.content, coverImage: validated.data.cover_image },
      userId
    );

    return jsonResult(
      200,
      { success: true, slug },
      { revalidate: publishRevalidation(slug), tags: COMMUNITY_MUTATION_TAGS }
    );
  }, BLOGPRESS_FAILURES.write);
}

export async function uploadMedia(
  identity: SessionIdentity,
  formData: FormData,
  headers: Headers
): Promise<HttpResult> {
  const { userId, supabase } = identity;
  return mapHandlerError(async () => {
    if (!isSameOrigin(headers)) {
      return forbidden();
    }

    const result = await createBlogpressMediaService(supabase).uploadImage(formData, userId);
    return jsonResult(200, result);
  }, BLOGPRESS_FAILURES.write);
}
