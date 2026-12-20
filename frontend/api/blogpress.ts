import { request } from '@/frontend/transport/http';
import type {
  BlogpressSyncSnapshot,
  Post,
  RestorePostSnapshot,
} from '@/shared/contracts/blogpress';
import type {
  ArtifactPostDraftInput,
  ArtifactPostDraftResponse,
  PostStatusInput,
} from '@/shared/contracts/community';

export interface PostFields {
  slug: string;
  content: string;
  cover_image: string;
  meta_title: string;
  meta_desc: string;
  /** Offline write contract (ADR-0029): client-minted id and logical write time. */
  clientId?: string;
  updatedAt?: string;
}

/**
 * Revives a tombstone by its id and the stamp the delete answered with (#1518).
 * The body does not travel: the row the delete tombstoned still holds it.
 */
export async function restorePost(snapshot: RestorePostSnapshot): Promise<void> {
  await request('/api/community/posts/restore', {
    method: 'POST',
    body: JSON.stringify(snapshot),
  });
}

/**
 * One bounded page of the owned snapshot (incl. tombstones) for the client
 * pull (ADR-0060, #2630). The merge is the store's own pending-aware LWW, so a
 * page re-read is idempotent; the caller is `pull.ts`, which follows pages and
 * persists the cursor in the Local Store.
 */
export async function getSyncSnapshot(cursor?: string | null): Promise<BlogpressSyncSnapshot> {
  const params = new URLSearchParams();
  if (cursor) params.set('since', cursor);
  const qs = params.toString();
  const data = await request<Partial<BlogpressSyncSnapshot>>(
    `/api/community/sync${qs ? `?${qs}` : ''}`
  );
  return {
    posts: data.posts ?? [],
    cursor: data.cursor ?? null,
    hasMore: Boolean(data.hasMore),
    resetRequired: Boolean(data.resetRequired),
  };
}

/**
 * The caller's draft and scheduled rows, for the profile that draws them
 * beside their published posts.
 *
 * Narrower than the sync snapshot on purpose: the editor reconciles every row
 * it owns, while a header draws a handful of unpublished ones and has no use
 * for the bodies of the rest.
 */
export async function getOwnUnpublishedPosts(): Promise<Post[]> {
  const body = await request<{ posts: Post[] }>('/api/community/posts/unpublished');
  return body.posts ?? [];
}

export async function createPost(
  payload?: PostFields & {
    id?: string;
    /** A new post published in the same request (#527); drafts omit it. */
    status?: PostStatusInput;
  }
): Promise<{ id: string; slug?: string }> {
  return request<{ id: string; slug?: string }>('/api/community/posts', {
    method: 'POST',
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

/**
 * Turns a note or an assistant answer into a community draft (#1952).
 *
 * The body sends the artifact's id, not its text: the server reads the member's
 * own row, so the draft carries exactly what they produced and records its
 * source. The answer is the draft the composer opens next.
 */
export async function createPostFromArtifact(
  input: ArtifactPostDraftInput
): Promise<ArtifactPostDraftResponse> {
  return request<ArtifactPostDraftResponse>('/api/community/posts/from-artifact', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updatePost(
  postId: string,
  fields: PostFields
): Promise<{ message?: string; errors?: Record<string, string[]> }> {
  try {
    return await request<{ message?: string; errors?: Record<string, string[]> }>(
      `/api/community/posts/${encodeURIComponent(postId)}`,
      { method: 'PATCH', body: JSON.stringify(fields) }
    );
  } catch (error) {
    return { message: error instanceof Error ? error.message : 'فشل حفظ المنشور' };
  }
}

export async function saveAndPublishPost(
  postId: string,
  fields: PostFields
): Promise<{ success?: boolean; errors?: Record<string, string[]> }> {
  return request<{ success?: boolean; errors?: Record<string, string[]> }>(
    `/api/community/posts/${encodeURIComponent(postId)}/save-and-publish`,
    { method: 'POST', body: JSON.stringify(fields) }
  );
}

export async function publishPost(postId: string): Promise<void> {
  await request(`/api/community/posts/${encodeURIComponent(postId)}/publish`, { method: 'POST' });
}

export async function unpublishPost(postId: string): Promise<void> {
  await request(`/api/community/posts/${encodeURIComponent(postId)}/unpublish`, {
    method: 'POST',
  });
}

export async function schedulePost(postId: string, publishAt: string): Promise<void> {
  await request(`/api/community/posts/${encodeURIComponent(postId)}/schedule`, {
    method: 'PATCH',
    body: JSON.stringify({ publish_at: publishAt }),
  });
}

/**
 * Tombstones a post. The response carries the stamp the tombstone now holds —
 * the token an undo hands back, so the client never re-sends the body it read
 * before the delete (#1518). Null when the delete was a replay of a row that had
 * already moved on.
 */
export async function deletePost(postId: string): Promise<{ updatedAt: string | null }> {
  const { updatedAt } = await request<{ success: boolean; updatedAt?: string | null }>(
    `/api/community/posts/${encodeURIComponent(postId)}`,
    { method: 'DELETE' }
  );
  return { updatedAt: updatedAt ?? null };
}

export async function setPostFeatured(postId: string, featured: boolean): Promise<void> {
  await request(`/api/community/posts/${encodeURIComponent(postId)}/featured`, {
    method: 'POST',
    body: JSON.stringify({ featured }),
  });
}

export type BulkPostAction = 'publish' | 'unpublish' | 'delete';

export async function bulkPostAction(
  action: BulkPostAction,
  postIds: string[]
): Promise<{ success: boolean; affected: number }> {
  return request<{ success: boolean; affected: number }>('/api/community/posts/bulk', {
    method: 'POST',
    body: JSON.stringify({ action, postIds }),
  });
}

export async function uploadImage(
  formData: FormData
): Promise<{ url: string } | { error: string }> {
  try {
    return await request<{ url: string } | { error: string }>('/api/community/media', {
      method: 'POST',
      body: formData,
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'فشل رفع الصُّورة' };
  }
}
