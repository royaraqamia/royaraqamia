import type { Metadata } from 'next';
import { loadCommunityMembers } from '@/backend/loaders/community';
import { loadFollowingFeed, resolveFollowingSession } from '@/backend/loaders/following-feed';
import { createFollowsService } from '@/backend/config/follows';
import { COMMUNITY_PAGE_SIZE } from '../_components/constants';
import { CommunityFollowingPageView } from '../_components/community-following-page';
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
 * The app target draws the same `CommunityFollowingPageView` from its
 * identity-partitioned device tier (#2506).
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
  const initialNow = Date.now();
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

  const [feed, membersPage] = await Promise.all([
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

  return (
    <CommunityFollowingPageView
      feed={feed}
      followingCount={followingCount}
      members={members}
      membersNextCursor={membersPage.nextCursor}
      states={rosterStates}
      query={query}
      cursor={cursor}
      initialNow={initialNow}
    />
  );
}
