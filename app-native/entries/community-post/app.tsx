'use client';

import { AppProviders } from '../../app-providers';
import { CommunityFrame } from '@/app/community/_components/community-frame';
import { CommunityPostView } from '@/app/community/[slug]/community-post-view';
import { CommunityPostBody } from '@/frontend/ui/community/post-body';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { ApiError, request } from '@/frontend/transport/http';
import { mentionedHandles } from '@/shared/text/linkify';
import { postExcerpt } from '@/shared/reading-time';
import type { Post, PostAuthorSummary, PostTag } from '@/shared/contracts/blogpress';

interface PostAnswer {
  post: Post & { author?: PostAuthorSummary | null };
  postTags: PostTag[];
}

interface PostRead extends PostAnswer {
  /** Plain strings, never a `Set`: the device copy is JSON (ADR-0268). */
  mentionHandles: string[];
}

/**
 * The post and the handles its body may link, in one read.
 *
 * The page resolves both in its server render (ADR-0192); the bundle asks the
 * same two endpoints through the transport seam, and keeps the pair as one
 * device copy so a cached article paints its underlines offline. A handle
 * lookup that fails is the same answer as an unknown handle: the words stay
 * text.
 */
async function readPost(slug: string, signal?: AbortSignal): Promise<PostRead> {
  const answer = await request<PostAnswer>(`/api/community/${encodeURIComponent(slug)}`, {
    signal,
  });
  const handles = mentionedHandles(answer.post.content ?? '');

  if (handles.length === 0) return { ...answer, mentionHandles: [] };

  try {
    const resolved = await request<{ handles: string[] }>('/api/users/mentions', {
      method: 'POST',
      body: JSON.stringify({ handles }),
      signal,
    });
    return { ...answer, mentionHandles: resolved.handles };
  } catch {
    return { ...answer, mentionHandles: [] };
  }
}

/** `/community/[slug]`: the site's post, fed by one device read (#2506). */
export function CommunityPostDocument({ slug }: { slug: string }) {
  return (
    <AppProviders>
      <CommunityPostScreen slug={slug} />
    </AppProviders>
  );
}

function CommunityPostScreen({ slug }: { slug: string }) {
  const { identity } = useLocalIdentity();
  const read = useCachedRead<PostRead>({
    identity,
    key: `community:post:${slug}`,
    read: (signal) => readPost(slug, signal),
  });

  if (!read.data) {
    // A `404` is the page's `notFound()`, not a connection that failed: the app
    // draws the same sentence the site does, and only a real failure asks the
    // reader to retry (ADR-0031's three answers kept apart).
    const missing = read.error instanceof ApiError && read.error.status === 404;
    return (
      <CommunityFrame>
        {missing ? (
          <CommunityPostView post={null} author={null} postTags={[]} />
        ) : read.failed ? (
          <ReadFailureNotice
            failure={toReadFailure(read.error, READ_FAILURE_COPY.title)}
            onRetry={() => void read.refresh()}
          />
        ) : null}
      </CommunityFrame>
    );
  }

  return (
    <CommunityFrame>
      <CommunityPostView
        post={read.data.post}
        author={read.data.post.author ?? null}
        postTags={read.data.postTags}
        body={
          <CommunityPostBody
            content={read.data.post.content ?? ''}
            coverImage={read.data.post.cover_image}
            excerpt={postExcerpt(read.data.post.content, read.data.post.meta_desc ?? '')}
            mentionHandles={new Set(read.data.mentionHandles)}
          />
        }
      />
    </CommunityFrame>
  );
}
