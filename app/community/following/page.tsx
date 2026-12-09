import type { Metadata } from 'next';
import { Suspense } from 'react';
import { loadCommunityMembers } from '@/backend/loaders/community';
import { loadFollowingFeed, resolveFollowingSession } from '@/backend/loaders/following-feed';
import { createFollowsService } from '@/backend/config/follows';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { CommunityIndexResults } from '../_components/community-index-results';
import { CommunityRosterStatesProvider } from '../_components/community-roster-states';
import { CommunitySearch } from '../_components/community-search';
import { CommunityTabs } from '../_components/community-tabs';
import {
  ResponsiveCommunityMembersPanel,
  ResponsiveCommunityMembersStrip,
} from '../_components/community-members-responsive';
import { ComposeFab } from '../_components/compose-fab';
import { COMMUNITY_PAGE_SIZE } from '../_components/constants';
import { CommunityIndexQuerySchema } from '@/shared/contracts/community';

/**
 * The member's own feed, at its own explicit URL (issue #2045). It used to be
 * the Community tab's door, which meant a guest and the twenty accounts that
 * follow nobody opened a page with no posts at all. The tab now opens the public
 * hub; this is the view a member reaches through the «متابَعاتك» tab beside it.
 *
 * Rendered per request, never cached: the answer is who the caller follows, and
 * `loadFollowingFeed` resolves the session and reads `following_feed` as the
 * caller through RLS. `noindex` keeps the crawler on the hub's canonical URL.
 */
export const dynamic = 'force-dynamic';

/** The caller's own feed: never reused from the client cache (ADR-0255). */
export const unstable_dynamicStaleTime = 0;

export const metadata: Metadata = {
  title: 'المجتمع',
  description: 'منشورات الأعضاء الذين تتابعهم في مجتمع رؤيَة رقَميَّة',
  robots: { index: false, follow: true },
};

export default async function CommunityFollowingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // One session resolution: the feed, the roster's states and the following
  // count all need this member, and each resolution is an auth round trip.
  const [session, params] = await Promise.all([resolveFollowingSession(), searchParams]);
  // The same validation the API uses keeps attacker-controlled cursors bounded.
  const parsed = CommunityIndexQuerySchema.safeParse({
    q: typeof params.q === 'string' ? params.q : '',
    cursor: typeof params.cursor === 'string' ? params.cursor || null : null,
  });
  const query = parsed.success ? parsed.data.q : '';
  const cursor = parsed.success ? parsed.data.cursor : null;

  const [{ posts, nextCursor, signedIn }, membersPage] = await Promise.all([
    loadFollowingFeed(session, cursor, query, COMMUNITY_PAGE_SIZE),
    loadCommunityMembers(),
  ]);
  const members = membersPage.members;

  // One service, two reads in parallel: the roster's states (so every row's
  // control is correct in the first paint) and the following count (so "nobody
  // followed yet" is a different sentence from "nothing new").
  const service = session ? createFollowsService() : null;
  const [rosterStates, followingCount] =
    session && service
      ? await Promise.all([
          service.statesFor(
            session.userId,
            members.map((member) => member.id)
          ),
          service.countsOf(session.userId).then((counts) => counts.following),
        ])
      : [undefined, 0];

  // Three empty feeds, three sentences: a guest has no follows yet by
  // definition, a member with none has to be shown where to find people, and a
  // member who follows people whose posts are not published yet is "nothing new"
  // rather than "nobody".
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
        <CommunityRosterStatesProvider members={members} states={rosterStates}>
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
                states={rosterStates}
                signInReturnTo="/community/following"
                nextCursor={membersPage.nextCursor}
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
                  initialQuery={query}
                  initialCursor={cursor}
                  source="following"
                  emptyKind={emptyKind}
                />
              </Suspense>
            </div>

            {/* `max-lg:hidden`, never `hidden lg:block`: a variant can only be
              outranked by another variant (ADR-0132). */}
            <ResponsiveCommunityMembersPanel
              members={members}
              states={rosterStates}
              signInReturnTo="/community/following"
              nextCursor={membersPage.nextCursor}
            />
          </div>
        </CommunityRosterStatesProvider>
      </div>

      <ComposeFab />
    </div>
  );
}
