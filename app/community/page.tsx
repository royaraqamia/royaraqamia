import type { Metadata } from 'next';
import { loadCommunityIndex, loadCommunityMembers } from '@/backend/loaders/community';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { ComposeFab } from './_components/compose-fab';
import { COMMUNITY_PAGE_SIZE } from './_components/constants';
import { CommunityHubBody } from './_components/community-hub-body';
import { CommunityTabs } from './_components/community-tabs';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { postExcerpt } from '@/shared/reading-time';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';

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

  const origin = getCanonicalOrigin();
  const listSchema = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    url: `${origin}/community`,
    itemListElement: posts.map((post, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      url: `${origin}/community/${encodeURIComponent(post.slug)}`,
      name: post.meta_title || postExcerpt(post.content ?? '', '') || 'منشور مجتمع',
    })),
  };

  return (
    <div className="min-h-screen text-foreground selection:bg-primary/30 selection:text-white pb-24">
      <SeoJsonLd value={listSchema} />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-2 sm:pt-4 relative z-10">
        <div className="text-center flex flex-col items-center">
          <SectionTitle as="h1">
            <SectionTitleHighlight>المجتمع</SectionTitleHighlight>
          </SectionTitle>
        </div>

        <CommunityTabs active="all" />
        <CommunityHubBody
          posts={posts}
          nextCursor={nextCursor}
          members={membersPage.members}
          membersNextCursor={membersPage.nextCursor}
        />
      </div>

      <ComposeFab />
    </div>
  );
}
