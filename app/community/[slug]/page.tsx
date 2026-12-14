import { notFound } from 'next/navigation';
import type { Metadata } from 'next';

import { CommunityPostBody } from '@/frontend/ui/community/post-body';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { CommunityPostView } from './community-post-view';
import { loadCommunityPost, loadPublishedPostSlugs } from '@/backend/loaders/community';
import { postExcerpt } from '@/shared/reading-time';
import { mentionedHandles } from '@/shared/text/linkify';
import { createMentionsService } from '@/backend/config/users';
import { COMMUNITY_POST_COPY } from './community-post-copy';

export const revalidate = 300;

export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const slugs = await loadPublishedPostSlugs();
  return slugs.map((slug) => ({ slug }));
}

export async function generateMetadata(props: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await props.params;
  // The page's cache entry already carries the post and its author; a second
  // loader with its own key used to read the same row again on a cold cache.
  const loaded = await loadCommunityPost(slug);
  const post = loaded?.post;

  if (!post) {
    return {
      title: COMMUNITY_POST_COPY.notFoundTitle,
      description: COMMUNITY_POST_COPY.notFoundBody,
    };
  }

  return {
    title: post.meta_title || postExcerpt(post.content, post.meta_desc ?? '') || 'منشور',
    description: post.meta_desc || postExcerpt(post.content),
    openGraph: post.cover_image ? { images: [{ url: post.cover_image }] } : undefined,
    twitter: post.cover_image
      ? { card: 'summary_large_image', images: [post.cover_image] }
      : { card: 'summary' },
    alternates: {
      canonical: `/community/${post.slug}`,
    },
  };
}

/**
 * One published post (#922).
 *
 * The route owns the load, the metadata, the prerendered slugs and the 404; the
 * article itself is `CommunityPostView`, the same component the app target's
 * post document renders from `/api/community/[slug]` (#2506). The body's
 * handles are resolved in this render (ADR-0192), so no client read is spent on
 * a cold, crawler-visible visit; the bundle resolves them in its device read.
 */
export default async function CommunityPostPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const loaded = await loadCommunityPost(slug);

  if (!loaded) notFound();

  const { post, author, postTags } = loaded;

  // One batch for the body's own handles, resolved with the render (ADR-0192).
  // A handle that names nobody stays text; the page is revalidated every five
  // minutes, so the answer rides the same cache as the post.
  const mentioned = mentionedHandles(post.content ?? '');
  const mentionHandles = new Set(
    mentioned.length > 0 ? await createMentionsService().resolve(mentioned) : []
  );

  const excerpt = postExcerpt(post.content, post.meta_desc ?? '');
  const postUrl = `${getCanonicalOrigin()}/community/${post.slug}`;
  const postSchema = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.meta_title || excerpt,
    description: post.meta_desc || excerpt,
    url: postUrl,
    mainEntityOfPage: postUrl,
    datePublished: post.published_at ?? post.created_at,
    dateModified: post.updated_at,
    inLanguage: 'ar',
    author: author
      ? {
          '@type': 'Person',
          name: author.name?.trim() || `@${author.username}`,
          url: `${getCanonicalOrigin()}/u/${encodeURIComponent(author.username)}`,
        }
      : undefined,
    image: post.cover_image ?? undefined,
  };

  return (
    <>
      <SeoJsonLd value={postSchema} />
      <CommunityPostView
        post={post}
        author={author}
        postTags={postTags}
        body={
          <CommunityPostBody
            content={post.content ?? ''}
            coverImage={post.cover_image}
            excerpt={excerpt}
            mentionHandles={mentionHandles}
          />
        }
      />
    </>
  );
}
