'use client';

import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { postExcerpt } from '@/shared/reading-time';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';
import type { PostSummary } from '@/shared/contracts/blogpress';
import type { PublicUser } from '@/shared/contracts/users';
import { ComposeFab } from './compose-fab';
import { CommunityHubBody } from './community-hub-body';
import { CommunityTabs } from './community-tabs';

export interface CommunityHubPageViewProps {
  posts: PostSummary[];
  nextCursor: string | null;
  /** Every visible, verified member — the supply filter is the sitemap's now. */
  members: PublicUser[];
  membersNextCursor: string | null;
  /**
   * A read that never reached the server with no device copy to paint. The app
   * target has no server render to fall back to, so it says so with the site's
   * `ReadFailureNotice` instead of an empty feed that would be a lie (ADR-0031).
   */
  feedFailure?: React.ReactNode;
}

/**
 * The public hub's whole screen, shared by `app/community/page.tsx` and the app
 * target's `/community` document (#2506).
 *
 * The server page feeds it `loadCommunityIndex` + `loadCommunityMembers`; the
 * bundle feeds it the same two answers through the device tier
 * (`/api/community/index`, `/api/community/members`, ADR-0268). One view, so the
 * feed, the roster, the search and the composer cannot drift between the site
 * and the app.
 */
export function CommunityHubPageView({
  posts,
  nextCursor,
  members,
  membersNextCursor,
  feedFailure,
}: CommunityHubPageViewProps) {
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
        {feedFailure ?? (
          <CommunityHubBody
            posts={posts}
            nextCursor={nextCursor}
            members={members}
            membersNextCursor={membersNextCursor}
          />
        )}
      </div>

      <ComposeFab />
    </div>
  );
}
