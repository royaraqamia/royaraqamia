import type { Metadata } from 'next';
import { loadCommunityIndex, loadCommunityMembers } from '@/backend/loaders/community';
import { CommunityHubPageView } from './_components/community-hub-page';
import { COMMUNITY_PAGE_SIZE } from './_components/constants';

/**
 * The public hub: the door the Community tab opens, and the one document every
 * visitor gets — a guest, a member who follows nobody, and a crawler all read
 * the same published posts (issue #2045).
 *
 * It is the old `/community/explore` read and cache, moved to the tab's URL:
 * `loadCommunityIndex` is one answer for everyone, ISR at 300 s, `canonical` to
 * itself, and the sitemap entry. `/community/explore` now answers 308 here, so
 * bookmarks and the old canonical keep working.
 *
 * The two tabs are addresses: this cached hub is «الكل», and the member's
 * per-viewer feed lives at `/community/following`. On a phone the body draws the
 * roster between the search and the posts, where it is reachable without a long
 * scroll past the feed.
 *
 * The screen itself is `CommunityHubPageView`, the same component the app
 * target's `/community` document renders (#2506); this page owns the two loads
 * and the route's cache.
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'المجتمع',
  description: 'كل ما نُشر في مجتمع رؤيَة رقَميَّة: أفكار، دروس، وقصص في العالم الرَّقمي',
  alternates: { canonical: '/community' },
};

export default async function CommunityPage() {
  const [{ posts, nextCursor }, membersPage] = await Promise.all([
    loadCommunityIndex(null, '', COMMUNITY_PAGE_SIZE),
    loadCommunityMembers(),
  ]);

  return (
    <CommunityHubPageView
      posts={posts}
      nextCursor={nextCursor}
      members={membersPage.members}
      membersNextCursor={membersPage.nextCursor}
    />
  );
}
