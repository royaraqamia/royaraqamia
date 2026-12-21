'use client';

import Link from 'next/link';
import { FileText, User } from 'lucide-react';

import { AvatarImage } from '@/frontend/ui/shared/avatar-image';
import { BoundedImage } from '@/frontend/ui/shared/bounded-image';
import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import { ViewerImageLink } from '@/frontend/ui/viewer/viewer-launcher';
import { markdownImageSources } from '@/frontend/ui/viewer/viewer-item';
import { PostViews } from '@/frontend/ui/shared/post-views';
import { MemberHandle } from '@/frontend/ui/shared/member-handle';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { postExcerpt } from '@/shared/reading-time';
import { markdownHeadings } from '@/shared/markdown/heading-ids';
import type { Post, PostAuthorSummary, PostTag } from '@/shared/contracts/blogpress';
import { SocialShare } from '@/app/community/_components/social-share';
import { POST_CARD_COPY } from '@/app/community/_components/post-card-copy';
import { CodeBlockEnhancer } from '@/app/community/_components/code-block-enhancer';
import { PostViewTracker } from '@/app/community/_components/post-view-tracker';
import { CommunityPostScope } from '@/app/community/_components/community-post-scope';
import { PostPublishedAt } from '@/app/community/_components/post-published-at';
import { PostTableOfContents } from './_components/post-table-of-contents';
import { COMMUNITY_POST_COPY } from './community-post-copy';
import { PostEngagementBar } from './_components/post-engagement-bar';
import { PostComments } from './_components/post-comments';

export interface CommunityPostViewProps {
  /** Null when the read answered `404`: the app draws the page's not-found face. */
  post: Post | null;
  author: PostAuthorSummary | null;
  postTags: PostTag[];
  /**
   * The rendered body. The site's page renders `CommunityPostBody` in its server
   * render and passes it here; the app target renders the same component on the
   * device. The shell never imports the Markdown pipeline, so the web page does
   * not ship a parser for a body it already rendered (#2506).
   */
  body?: React.ReactNode;
}

/**
 * One published post's shell, shared by `app/community/[slug]/page.tsx` and the
 * app target's post document (#2506).
 *
 * Everything around the body — the author line, the cover, the tags, the
 * engagement bar and the thread — is one component for both renderers. The body
 * is a prop because the site renders it on the server and the bundle renders it
 * on the device; `CommunityPostBody` is the one implementation of the article's
 * words, and this shell is the one implementation of the page around it.
 */
export function CommunityPostView({ post: p, author, postTags, body }: CommunityPostViewProps) {
  if (!p) {
    return (
      <EmptyState
        icon={FileText}
        title={COMMUNITY_POST_COPY.notFoundTitle}
        description={COMMUNITY_POST_COPY.notFoundBody}
      />
    );
  }

  const headings = markdownHeadings(p.content ?? '');
  const postUrl = `${getCanonicalOrigin()}/community/${p.slug}`;
  const hasHeadings = headings.length > 0;
  const excerpt = postExcerpt(p.content, p.meta_desc ?? '');
  /** The cover and the body's pictures form one gallery, scoped to this post. */
  const imageSources = markdownImageSources(p.content, p.cover_image, excerpt);

  return (
    <>
      <PostViewTracker slug={p.slug} />
      <CommunityPostScope postId={p.id} />
      <CodeBlockEnhancer />

      <div className="max-w-5xl mx-auto">
        <article aria-label={excerpt} data-visual="community-post" className="pb-32">
          {/* The publisher, the facts, and the one action that belongs to the
              whole post. The date used to sit in its own right-aligned row above
              the body, which read as an orphan; it is now the caption of the
              identity it belongs to. */}
          <header className="mx-auto mb-8 max-w-2xl sm:mb-10">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-3">
              <div className="flex min-w-0 flex-col gap-2">
                {author?.name && (
                  <Link
                    href={`/u/${encodeURIComponent(author.username)}`}
                    aria-label={COMMUNITY_POST_COPY.authorProfileLabel.replace(
                      '{name}',
                      author.name
                    )}
                    data-visual="community-post-author"
                    className="flex w-fit items-center gap-2.5 hover:opacity-85 transition-opacity duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    <span className="relative inline-flex size-7 shrink-0">
                      <AvatarImage
                        src={author.avatar_url}
                        alt={author.name}
                        width={28}
                        height={28}
                        sizes="28px"
                        className="rounded-full object-cover ring-2 ring-primary/20"
                        fallback={
                          <span
                            aria-hidden="true"
                            className="flex size-7 items-center justify-center rounded-full bg-primary/15 font-medium text-primary"
                          >
                            <User className="size-3.5" />
                          </span>
                        }
                      />
                    </span>
                    <span className="flex min-w-0 flex-col text-start">
                      <span className="font-bold text-foreground leading-tight">{author.name}</span>
                      <span className="text-[11px] text-muted-foreground leading-tight">
                        <MemberHandle
                          username={author.username}
                          className="text-[11px] leading-tight text-muted-foreground"
                        />
                      </span>
                    </span>
                  </Link>
                )}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                  {p.published_at && <PostPublishedAt publishedAt={p.published_at} />}
                  <PostViews count={p.view_count} />
                </div>
              </div>

              <SocialShare url={postUrl} title={excerpt} label={POST_CARD_COPY.shareAction} />
            </div>
          </header>

          {/* One measure at every width: the body is a fixed column and the
              contents rail sits beside it on wide screens, never inside it. A
              post with a heading used to be 75px narrower than one without. */}
          <div className="flex justify-center gap-12 items-start">
            <div id="article-body" className="w-full min-w-0 max-w-2xl">
              {p.cover_image && (
                <ViewerImageLink
                  sources={imageSources}
                  dataVisual="community-post-cover"
                  className="group relative aspect-video w-full overflow-hidden rounded-2xl sm:rounded-3xl mb-8 bg-muted/60 border border-border/50 shadow-xl shadow-foreground/3 transition-safe duration-500 hover:shadow-2xl hover:border-border/80 cursor-zoom-in"
                >
                  <BoundedImage
                    src={p.cover_image}
                    alt={excerpt}
                    fill
                    sizes="(max-width: 768px) 100vw, 672px"
                    className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.02]"
                    priority
                  />
                  <span className="absolute inset-0 ring-1 ring-inset ring-foreground/10 rounded-2xl sm:rounded-3xl pointer-events-none" />
                </ViewerImageLink>
              )}

              {postTags.length > 0 && (
                <div
                  data-visual="community-post-tags"
                  className="mb-8 flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground"
                >
                  {postTags.map((tag) => (
                    <span
                      key={tag.id}
                      className="inline-flex items-center rounded-full bg-primary/10 border border-primary/20 px-3 py-1 text-xs font-bold text-primary"
                    >
                      #{tag.name}
                    </span>
                  ))}
                </div>
              )}

              {body}

              {/* Where a reader finishes is where the actions go: like, the
                  thread's count, and the owner's menu. The thread follows, so
                  the page ends in a conversation rather than in whitespace. */}
              <PostEngagementBar post={p} label={excerpt} />
              <PostComments postId={p.id} slug={p.slug} postAuthorId={p.author_id} />
            </div>

            {hasHeadings && <PostTableOfContents headings={headings} />}
          </div>
        </article>
      </div>
    </>
  );
}
