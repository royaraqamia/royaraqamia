import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadCommunityMember } from '@/backend/loaders/community';
import { createFollowsService } from '@/backend/config/follows';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';
import { ProfileView } from './profile-view';
import { PROFILE_COPY } from './profile-copy';

/**
 * Rendered per request, and the same for every visitor.
 *
 * The page used to be rendered for the viewer who asked: the follow control,
 * the two numbers above it, the chat door, last seen and the owner's drafts all
 * needed the session. That made the document one person's copy, and the client
 * router cache could not hold it safely - following someone left a pre-write
 * header for `staleTimes.dynamic`, so the profile exported
 * `unstable_dynamicStaleTime = 0` and every visit paid for an RSC render
 * (ADR-0255).
 *
 * The half that rarely changes - the member, their posts, the public counts,
 * the canonical and the JSON-LD - is the document now. The half that is about
 * the reader left the render, and the article itself is `ProfileView`: the same
 * component the app target renders from `/api/users/[username]` (#2506).
 *
 * `force-dynamic` stays. The reads are tag-cached, but the static alternative
 * would pin a member's name, bio and posts until the route's own window
 * expired, while publishing a post only invalidates the data tag. A per-request
 * render is the cheap half of this page; the render is what the cached
 * document skips.
 */
export const dynamic = 'force-dynamic';

/** Handles may be Arabic, so the href is percent-encoded; accept both forms. */
function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function generateMetadata(props: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await props.params;
  const page = await loadCommunityMember(decodeHandle(username));

  if (!page) {
    return {
      title: PROFILE_COPY.notFoundTitle,
      description: PROFILE_COPY.notFoundBody,
    };
  }

  const name = page.member.name?.trim() || `@${page.member.username}`;
  return {
    title: name,
    description: page.member.bio?.trim() || `منشورات ${name} على مجتمع رؤيَة رقَميَّة.`,
    // The same percent-encoded handle the sitemap and every internal link use.
    alternates: { canonical: `/u/${encodeURIComponent(page.member.username)}` },
  };
}

export default async function MemberProfilePage(props: { params: Promise<{ username: string }> }) {
  const { username } = await props.params;
  const page = await loadCommunityMember(decodeHandle(username));

  if (!page) notFound();

  const { member, posts } = page;

  // The two numbers are public (an aggregate over the follow graph), so they
  // are part of the document. The viewer's standing is not, and neither is
  // anything else about the reader: those are read on the device.
  const counts = await createFollowsService().countsOf(member.id);

  const name = member.name?.trim() || `@${member.username}`;
  const profileUrl = `${getCanonicalOrigin()}/u/${encodeURIComponent(member.username)}`;
  const profileSchema = {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: profileUrl,
    inLanguage: 'ar',
    mainEntity: {
      '@type': 'Person',
      name,
      alternateName: `@${member.username}`,
      url: profileUrl,
      image: member.avatar_url ?? undefined,
      description: member.bio?.trim() || undefined,
    },
  };

  return (
    <>
      <SeoJsonLd value={profileSchema} />
      <ProfileView member={member} posts={posts} counts={counts} />
    </>
  );
}
