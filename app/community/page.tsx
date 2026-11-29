import type { Metadata } from 'next';
import { loadCommunityIndex, loadCommunityMembers } from '@/backend/loaders/community';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ComposeFab } from './_components/compose-fab';
import { COMMUNITY_PAGE_SIZE } from './_components/constants';
import { CommunityHubBody } from './_components/community-hub-body';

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
 * The body draws the feed before the roster (#1952): the roster is a consequence
 * of supply, not the page's opening offer. The per-viewer offer below the feed is
 * decided in the browser, because a cached document cannot know who is asking.
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'كل المنشورات',
  description: 'كل ما نُشر في مجتمع رؤيَة رقَميَّة: أفكار، دروس، وقصص في العالم الرَّقمي',
  alternates: { canonical: '/community' },
};

export default async function CommunityPage() {
  const [{ posts, nextCursor }, members] = await Promise.all([
    loadCommunityIndex(null, '', COMMUNITY_PAGE_SIZE),
    loadCommunityMembers(),
  ]);

  return (
    <div className="min-h-screen text-foreground selection:bg-primary/30 selection:text-white pb-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-2 sm:pt-4 relative z-10">
        <div className="text-center flex flex-col items-center mb-8 sm:mb-10 lg:mb-12">
          <SectionTitle as="h1">
            <SectionTitleHighlight>كل المنشورات</SectionTitleHighlight>
          </SectionTitle>
        </div>

        <CommunityHubBody posts={posts} nextCursor={nextCursor} members={members} />
      </div>

      <ComposeFab />
    </div>
  );
}
