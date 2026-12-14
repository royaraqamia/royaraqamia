'use client';

import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { LAST_SEEN_LABELS } from '@/frontend/ui/chats/last-seen-labels';
import { LinkifiedText } from '@/frontend/ui/shared/linkified-text';
import { FollowCountsBar } from '@/frontend/ui/shared/follow-counts';
import { ProfileFollowBadge, ProfileFollowButton } from '@/frontend/ui/shared/profile-follow-state';
import { ProfileHeader } from '@/frontend/ui/shared/profile-header';
import { PostCard } from '@/app/community/_components/post-card';
import { MemberChatCta } from '@/app/community/_components/member-chat-cta';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';
import type { FollowCounts } from '@/shared/contracts/follows';
import type { PostSummary } from '@/shared/contracts/blogpress';
import type { MemberGender } from '@/shared/contracts/users';

export interface ProfileMember {
  id: string;
  username: string;
  name: string | null;
  avatar_url: string | null;
  bio: string | null;
  verified: boolean;
  /** The public presence stamp, when the read carries it (the page's row does). */
  last_seen_at?: string | null;
  gender?: MemberGender | null;
}
import { ProfilePostsSection } from './_components/profile-posts';
import { PROFILE_COPY } from './profile-copy';

export interface ProfileViewProps {
  member: ProfileMember;
  posts: PostSummary[];
  counts: FollowCounts;
}

function displayName(member: { name: string | null; username: string }): string {
  return member.name?.trim() || `@${member.username}`;
}

/**
 * A member's public profile, shared by `app/u/[username]/page.tsx` and the app
 * target's profile document (#2506).
 *
 * The half that rarely changes — the member, their posts, the public counts,
 * the canonical and the JSON-LD — is the data both renderers feed it. The half
 * that is about the reader (`ProfileFollowBadge`, `ProfileFollowButton`,
 * `MemberChatCta`, the count links and the drafts) already reads the device, so
 * the same component is correct for a server render and for the bundle's
 * device-tier read (`/api/users/[username]`, ADR-0255, ADR-0268).
 */
export function ProfileView({ member, posts, counts }: ProfileViewProps) {
  const name = displayName(member);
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
