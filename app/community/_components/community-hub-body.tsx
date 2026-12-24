'use client';

import { Suspense } from 'react';

import type { PostSummary } from '@/shared/contracts/blogpress';
import type { PublicUser } from '@/shared/contracts/users';
import { CommunityIndexResults } from './community-index-results';
import { CommunityRosterStatesProvider } from './community-roster-states';
import { CommunitySearch } from './community-search';
import {
  ResponsiveCommunityMembersPanel,
  ResponsiveCommunityMembersStrip,
} from './community-members-responsive';

export interface CommunityHubBodyProps {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Every visible, verified member — the supply filter is the sitemap's now. */
  members: PublicUser[];
  membersNextCursor: string | null;
  /** The server render's clock, so the feed hydrates on the same age sentence. */
  initialNow?: number;
}

/**
 * The public hub's body, in reading order.
 *
 * The old hub opened with nineteen follow buttons over four posts, and the later
 * fix pushed the roster below the feed. On a phone that put both the roster and
 * the personal-feed door a long scroll past the search. The search now leads,
 * the roster follows it, and the posts come after — the roster lists every
 * visible member and is omitted only when there are none. The desktop rail stays
 * beside the feed.
 *
 * Kept apart from the page so the ordering is asserted without a server read;
 * the page owns the two loads and the route's cache.
 */
export function CommunityHubBody({
  posts,
  nextCursor,
  members,
  membersNextCursor,
  initialNow,
}: CommunityHubBodyProps) {
  return (
    <CommunityRosterStatesProvider members={members}>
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
            signInReturnTo="/community"
            nextCursor={membersNextCursor}
          />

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
              initialPosts={posts}
              initialNextCursor={nextCursor}
              initialNow={initialNow}
            />
          </Suspense>
        </div>

        <ResponsiveCommunityMembersPanel
          members={members}
          signInReturnTo="/community"
          nextCursor={membersNextCursor}
        />
      </div>
    </CommunityRosterStatesProvider>
  );
}
