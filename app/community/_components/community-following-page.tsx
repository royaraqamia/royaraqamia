'use client';

import { Suspense } from 'react';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import type { PostSummary } from '@/shared/contracts/blogpress';
import type { PublicUser } from '@/shared/contracts/users';
import type { FollowState } from '@/shared/contracts/follows';
import { CommunityIndexResults } from './community-index-results';
import { CommunityRosterStatesProvider } from './community-roster-states';
import { CommunitySearch } from './community-search';
import { CommunityTabs } from './community-tabs';
import {
  ResponsiveCommunityMembersPanel,
  ResponsiveCommunityMembersStrip,
} from './community-members-responsive';
import { ComposeFab } from './compose-fab';

export interface CommunityFollowingFeed {
  posts: PostSummary[];
  nextCursor: string | null;
  signedIn: boolean;
}

export interface CommunityFollowingPageViewProps {
  feed: CommunityFollowingFeed;
  /** How many members the caller follows; the empty feed's sentence depends on it. */
  followingCount: number;
  members: PublicUser[];
  membersNextCursor: string | null;
  states?: Record<string, FollowState>;
  query: string;
  cursor: string | null;
  /** The server render's clock, so the feed hydrates on the same age sentence. */
  initialNow?: number;
  /** A read that never reached the server with no copy to paint (see the hub view). */
  feedFailure?: React.ReactNode;
}

/**
 * The member's own feed, shared by `app/community/following/page.tsx` and the
 * app target's document (#2506).
 *
 * The web page resolves the session on the server and reads the feed with it;
 * the bundle paints the last answer from the identity-partitioned device tier
 * (`/api/community/following`, ADR-0268) and revalidates behind it. The three
 * empty sentences stay one decision: a guest has no follows by definition, a
 * member with none has to be shown where to find people, and a member whose
 * followees have published nothing yet is "nothing new" rather than "nobody".
 */
export function CommunityFollowingPageView({
  feed,
  followingCount,
  members,
  membersNextCursor,
  states,
  query,
  cursor,
  initialNow,
  feedFailure,
}: CommunityFollowingPageViewProps) {
  const { signedIn } = feed;
  const emptyKind = !signedIn ? 'guest' : followingCount === 0 ? 'no-follows' : 'none';

  return (
    <div className="min-h-screen text-foreground selection:bg-primary/30 selection:text-white pb-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-2 sm:pt-4 relative z-10">
        <div className="text-center flex flex-col items-center">
          <SectionTitle as="h1">
            <SectionTitleHighlight>المجتمع</SectionTitleHighlight>
          </SectionTitle>
        </div>

        <CommunityTabs active="following" />

        {/* Both steps of the two-column pair are variants, never a base utility
            plus a variant: whichever surface's stylesheet was appended last wins
            a contest on a base class (ADR-0132). */}
        <CommunityRosterStatesProvider members={members} states={states}>
          <div className="grid items-start max-lg:grid-cols-1 max-lg:gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
            <div className="min-w-0">
              <Suspense
                fallback={
                  <div
                    className="mx-auto mb-8 h-11 w-full max-w-xl rounded-xl bg-muted/20 animate-pulse sm:mb-10"
                    aria-hidden="true"
                  />
                }
              >
                <div className="mx-auto mb-8 w-full max-w-xl sm:mb-10">
                  <CommunitySearch />
                </div>
              </Suspense>

              <ResponsiveCommunityMembersStrip
                members={members}
                states={states}
                signInReturnTo="/community/following"
                nextCursor={membersNextCursor}
              />

              {feedFailure ?? (
                <Suspense
                  fallback={
                    <div className="mx-auto flex w-full max-w-xl flex-col gap-6" aria-hidden="true">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div
                          key={i}
                          className="rounded-3xl border border-border bg-muted/20 overflow-hidden animate-pulse"
                        >
                          <div className="aspect-16/10 w-full bg-muted/60" />
                          <div className="p-6 sm:p-7 space-y-3">
                            <div className="h-5 w-3/4 rounded-full bg-muted/70" />
                            <div className="h-3.5 w-full rounded-full bg-muted/50" />
                            <div className="h-3.5 w-2/3 rounded-full bg-muted/50" />
                          </div>
                        </div>
                      ))}
                    </div>
                  }
                >
                  <CommunityIndexResults
                    initialPosts={feed.posts}
                    initialNextCursor={feed.nextCursor}
                    initialQuery={query}
                    initialCursor={cursor}
                    source="following"
                    emptyKind={emptyKind}
                    initialNow={initialNow}
                  />
                </Suspense>
              )}
            </div>

            {/* `max-lg:hidden`, never `hidden lg:block`: a variant can only be
              outranked by another variant (ADR-0132). */}
            <ResponsiveCommunityMembersPanel
              members={members}
              states={states}
              signInReturnTo="/community/following"
              nextCursor={membersNextCursor}
            />
          </div>
        </CommunityRosterStatesProvider>
      </div>

      <ComposeFab />
    </div>
  );
}
