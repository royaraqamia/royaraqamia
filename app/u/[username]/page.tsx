import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadCommunityMember } from '@/backend/loaders/community';
import { createFollowsService } from '@/backend/config/follows';
import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { LAST_SEEN_LABELS } from '@/frontend/ui/chats/last-seen-labels';
import { LinkifiedText } from '@/frontend/ui/shared/linkified-text';
import { FollowCountsBar } from '@/frontend/ui/shared/follow-counts';
import { ProfileFollowBadge, ProfileFollowButton } from '@/frontend/ui/shared/profile-follow-state';
import { ProfileHeader } from '@/frontend/ui/shared/profile-header';
import { PostCard } from '@/app/community/_components/post-card';
import { MemberChatCta } from '@/app/community/_components/member-chat-cta';
import { ProfilePostsSection } from './_components/profile-posts';
import { PROFILE_COPY } from './profile-copy';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';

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
 * the reader left the render: `ProfileFollowBadge`, `ProfileFollowButton`,
 * `MemberChatCta`, `FollowCountsBar`'s owner links and
 * `ProfilePostsSection`'s drafts read it on the device, and the follow control
 * stands pending until the server answers. Without `unstable_dynamicStaleTime =
 * 0`, a revisit inside `staleTimes.dynamic` paints this document from the
 * router cache; a cold visit still gets the server render.
 *
 * `force-dynamic` stays. The reads are tag-cached, but the static alternative
 * would pin a member's name, bio and posts until the route's own window
 * expired, while publishing a post only invalidates the data tag. A per-request
 * render is the cheap half of this page; the render is what the cached
 * document skips.
 */
export const dynamic = 'force-dynamic';

function displayName(member: { name: string | null; username: string }): string {
  return member.name?.trim() || `@${member.username}`;
}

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

  const name = displayName(page.member);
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
  const name = displayName(member);

  // The two numbers are public (an aggregate over the follow graph), so they
  // are part of the document. The viewer's standing is not, and neither is
  // anything else about the reader: those are read below, on the device.
  const counts = await createFollowsService().countsOf(member.id);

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
      <div className="mx-auto max-w-4xl">
        <ProfileHeader
          memberId={member.id}
          avatar={
            <PresenceAvatar
              name={member.name}
              avatarUrl={member.avatar_url}
              size="xl"
              sizes="80px"
              className="group"
              lastSeenAt={member.last_seen_at ?? null}
              gender={member.gender ?? null}
            />
          }
        >
          <div className="min-w-0">
            <h1
              data-visual="profile-name"
              className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              {name}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground" dir="ltr">
              @{member.username}
            </p>
            {/* The stamp is the member's public row, so it paints in the
                document. It is no longer suppressed on your own page: the
                render cannot know who is reading it, and the line is the same
                fact either way (ADR-0255's 2026-12-13 amendment). */}
            <LastSeenLine
              labels={LAST_SEEN_LABELS}
              lastSeenAt={member.last_seen_at ?? null}
              gender={member.gender ?? null}
              className="mt-0.5 text-center text-sm"
            />
            <ProfileFollowBadge username={member.username} memberId={member.id} />
            <FollowCountsBar username={member.username} counts={counts} memberId={member.id} />
            {member.bio?.trim() && (
              <p
                data-visual="profile-bio"
                className="mx-auto mt-4 max-w-prose text-sm leading-relaxed text-muted-foreground"
              >
                <LinkifiedText text={member.bio} />
              </p>
            )}
            {/* The button and the chat door sit on one line: both are "what you
              can do about this member", and the follower counts above them are
              the same relationship counted. Both resolve who is reading from
              the device, and the follow button is pending until the server
              answers its standing. */}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <ProfileFollowButton
                username={member.username}
                name={member.name}
                memberId={member.id}
              />
              <MemberChatCta username={member.username} memberId={member.id} />
            </div>
          </div>
        </ProfileHeader>

        <section className="mt-10" aria-label={PROFILE_COPY.postsAriaLabel.replace('{name}', name)}>
          <h2
            data-visual="profile-posts"
            className="mb-6 text-lg font-bold tracking-tight text-foreground"
          >
            {PROFILE_COPY.postsHeading}
          </h2>

          <ProfilePostsSection
            memberId={member.id}
            emptyTitle={PROFILE_COPY.emptyTitle}
            emptyDescription={PROFILE_COPY.emptyBody.replace('{name}', name)}
            hasPublished={posts.length > 0}
          >
            {posts.map((post, index) => (
              <div key={post.id} data-visual={index === 0 ? 'profile-first-post' : undefined}>
                <PostCard post={post} index={index} showPinned />
              </div>
            ))}
          </ProfilePostsSection>
        </section>
      </div>
    </>
  );
}
