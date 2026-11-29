'use client';

import Link from 'next/link';
import { FileText } from 'lucide-react';
import { Button } from '@/frontend/ui/primitives/button';
import { NeedsConnection } from '@/frontend/ui/shared/needs-connection';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { useSession } from '@/frontend/state/session-provider';
import { COMMUNITY_FEED_COPY } from './community-feed-copy';
import type { PostSummary } from '@/shared/contracts/blogpress';
import { PostCard } from './post-card';
import { LoadMore } from './load-more';

interface CommunityResultsProps {
  /** The page that owns this feed, for the no-JS "load more" link. */
  path: string;
  /** False once the session's appended-page budget is spent. */
  canLoadMore?: boolean;
  posts: PostSummary[];
  nextCursor: string | null;
  query: string;
  onLoadMore: () => void;
  isLoadingMore: boolean;
  /** The next-page read's error, shown instead of a button that would do nothing. */
  loadMoreError?: unknown;
  onRetryLoadMore?: () => void;
  /**
   * The read that filled the list failed. The cause decides the face — an
   * unreachable server is `NeedsConnection`, a refusal is "the request did not
   * complete" (ADR-0031) — and the words for both are the feed's own.
   */
  pageError?: unknown;
  onRetryPage?: () => void;
  /**
   * The rows are the snapshot this device kept: shown with the banner that says
   * so, never passed off as a fresh read (#555).
   */
  stale?: boolean;
  /**
   * Why there are no rows, when it is not the search that emptied the list.
   *
   * `no-follows` is the personal feed's normal first day, and `guest` is the
   * same page before signing in. Both are a different sentence from "nothing
   * was ever published" — the visitor needs to know what to do next, and only
   * one of the three has nothing to do.
   */
  emptyKind?: 'none' | 'no-follows' | 'guest';
  /**
   * The hub is one cached document for every visitor, so its viewer-dependent
   * offer is decided in the browser: a guest is offered sign-in *after* the
   * posts, and a member is offered their own follows view. The personal feed
   * leaves this off — it is already that view.
   */
  hubOffer?: boolean;
}

/**
 * What the feed draws, once the island has decided what there is to draw.
 *
 * It is the app's reference for the surface (#658): the island above fetches and
 * pages, this component owns the empty state, the snapshot banner and the two
 * failure faces, so the words the app shows are the words in this file's copy
 * source rather than a string it typed.
 */
export function CommunityResults({
  path,
  canLoadMore = true,
  posts,
  nextCursor,
  query,
  onLoadMore,
  isLoadingMore,
  loadMoreError,
  onRetryLoadMore,
  pageError,
  onRetryPage,
  stale = false,
  emptyKind = 'none',
  hubOffer = false,
}: CommunityResultsProps) {
  const { user, isLoading } = useSession();
  const pageFailure =
    pageError == null ? null : toReadFailure(pageError, COMMUNITY_FEED_COPY.pageError);
  const loadFailure =
    loadMoreError == null ? null : toReadFailure(loadMoreError, COMMUNITY_FEED_COPY.loadMoreError);

  // A failed read with nothing kept is the whole answer; with a snapshot it is a
  // banner over the rows this device last showed.
  if (pageFailure && !stale) {
    return (
      <ReadFailureNotice
        failure={pageFailure}
        onRetry={onRetryPage}
        className="my-8 rounded-3xl border border-border bg-muted/20"
      />
    );
  }

  return (
    <>
      {stale && (
        <div className="mb-4">
          <NeedsConnection
            variant="inline"
            message={COMMUNITY_FEED_COPY.staleMessage}
            onRetry={onRetryPage}
          />
        </div>
      )}

      {posts.length === 0 ? (
        <div className="relative mx-auto my-8 flex w-full max-w-xl flex-col items-center justify-center overflow-hidden rounded-3xl border border-border bg-muted/20 px-6 py-24 text-center shadow-2xl">
          <div className="size-16 rounded-2xl bg-muted/50 border border-border flex items-center justify-center mb-6 shadow-inner text-muted-foreground">
            <FileText className="size-8 stroke-[1.5]" />
          </div>
          <h2 className="text-2xl font-bold text-foreground tracking-tight mb-2">
            {query
              ? 'لا توجد نتائج للبحث'
              : emptyKind === 'guest'
                ? COMMUNITY_FEED_COPY.guestEmptyTitle
                : emptyKind === 'no-follows'
                  ? COMMUNITY_FEED_COPY.followingEmptyTitle
                  : COMMUNITY_FEED_COPY.emptyTitle}
          </h2>
          <p className="text-sm sm:text-base text-muted-foreground max-w-md mb-8 leading-relaxed">
            {query
              ? 'لم نعثر على منشورات تُطابق بحثك. جرِّب كلمات بحث مختلفة.'
              : emptyKind === 'guest'
                ? COMMUNITY_FEED_COPY.guestEmptyBody
                : emptyKind === 'no-follows'
                  ? COMMUNITY_FEED_COPY.followingEmptyBody
                  : COMMUNITY_FEED_COPY.emptyBody}
          </p>
          {/* ADR-0173 line 21 promised a link to the public hub from every
              empty state. It used to live inside `query &&`, so the guest and
              no-follows states forgot it; the hub is now `/community` itself
              and the link is unconditional (#2045). */}
          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
            {emptyKind === 'guest' && (
              // The guest state's one action is the whole page's next step, so
              // it goes to sign-in with this feed as the destination rather
              // than asking the question in a dialogue first.
              <SignInCta href="/auth/login?redirect=/community/following">
                {COMMUNITY_FEED_COPY.guestSignIn}
              </SignInCta>
            )}
            <Link href="/community">
              <Button
                variant="outline"
                className="rounded-full bg-muted/50 border-border text-foreground hover:bg-muted/70 hover:border-border transition-safe duration-300 px-6"
              >
                {COMMUNITY_FEED_COPY.hubLink}
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
            {posts.map((post, index) => (
              <PostCard key={post.id} post={post} index={index} />
            ))}
          </div>

          {nextCursor &&
            canLoadMore &&
            (loadFailure ? (
              <ReadFailureNotice
                failure={loadFailure}
                onRetry={onRetryLoadMore}
                variant="inline"
                className="my-8"
              />
            ) : (
              <LoadMore
                path={path}
                cursor={nextCursor}
                query={query}
                isLoading={isLoadingMore}
                onLoadMore={onLoadMore}
                label={COMMUNITY_FEED_COPY.loadMore}
                loadingLabel={COMMUNITY_FEED_COPY.loading}
                ariaLabel={COMMUNITY_FEED_COPY.loadMoreAria}
              />
            ))}
        </>
      )}

      {/* The cached hub cannot know who is asking, so this offer settles in the
          browser: guests get sign-in below the posts instead of a wall in place
          of them, and members get the control that opens their follows view. */}
      {hubOffer && !isLoading && posts.length > 0 && (
        <div className="mx-auto my-10 w-full max-w-xl rounded-3xl border border-border bg-muted/20 px-6 py-8 text-center">
          {user ? (
            <Link href="/community/following">
              <Button
                variant="outline"
                className="rounded-full bg-muted/50 border-border text-foreground hover:bg-muted/70 hover:border-border transition-safe duration-300 px-6"
              >
                {COMMUNITY_FEED_COPY.followsLink}
              </Button>
            </Link>
          ) : (
            <>
              <h2 className="text-xl font-bold text-foreground tracking-tight mb-2">
                {COMMUNITY_FEED_COPY.guestEmptyTitle}
              </h2>
              <p className="text-sm text-muted-foreground mb-6 leading-relaxed">
                {COMMUNITY_FEED_COPY.guestEmptyBody}
              </p>
              <SignInCta href="/auth/login?redirect=/community">
                {COMMUNITY_FEED_COPY.guestSignIn}
              </SignInCta>
            </>
          )}
        </div>
      )}
    </>
  );
}
