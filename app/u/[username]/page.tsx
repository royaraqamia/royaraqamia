import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FileText } from 'lucide-react';
import { loadCommunityMember, loadOwnUnpublishedPosts } from '@/backend/loaders/community';
import { identity } from '@/backend/config/identity';
import { createFollowsService } from '@/backend/config/follows';
import { PresenceAvatar } from '@/frontend/ui/shared/presence-avatar';
import { LastSeenLine } from '@/frontend/ui/chats/last-seen';
import { LAST_SEEN_LABELS } from '@/frontend/ui/chats/last-seen-labels';
import { LinkifiedText } from '@/frontend/ui/shared/linkified-text';
import { FollowButton } from '@/frontend/ui/shared/follow-button';
import { FollowBadge } from '@/frontend/ui/shared/follow-badge';
import { FollowCountsBar } from '@/frontend/ui/shared/follow-counts';
import { ProfileHeader } from '@/frontend/ui/shared/profile-header';
import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import { PostCard } from '@/app/community/_components/post-card';
import { OwnUnpublishedPosts } from './_components/own-unpublished-posts';
import { MemberChatCta } from '@/app/community/_components/member-chat-cta';
import { PROFILE_COPY } from './profile-copy';
import { getCanonicalOrigin } from '@/frontend/shared/constants';
import { SeoJsonLd } from '@/frontend/ui/seo/json-ld';

/**
 * Rendered per request, because part of this page is about the viewer: the
 * follow control, the two numbers above it and the chat door are *your*
 * standing with this member, and a document cached for everyone can only answer
 * them by guessing or by asking the browser afterwards.
 *
 * Asking the browser was the first attempt and it felt heavy: two skeletons in
 * the middle of a profile header, a read that waited on `/api/me`, and a layout
 * that settled after paint. Here the answer arrives with the HTML, and the reads
 * behind the page - the member, their posts - are still cached
 * (`loadCommunityMember`), so what is per request is one aggregate and one edge.
 */
export const dynamic = 'force-dynamic';

/**
 * The browser's route cache does not answer for this page either.
 *
 * `force-dynamic` opts out of the server caches only; Next still keeps a dynamic
 * render in the client cache for `staleTimes.dynamic` (120 s, `next.config.js`),
 * and a follow written from this or another screen cannot invalidate it. That
 * copy is the pre-write header this page must never show again, so every
 * navigation asks the server - the same class the service worker refuses to
 * store (`public/sw-routing.js`, `isViewerDocument`; ADR-0255).
 */
export const unstable_dynamicStaleTime = 0;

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

  // One read for the two numbers and the viewer's standing. A guest reads the
  // numbers too - they are public - and `not_following`, which is true of
  // everyone they are not signed in as.
  const { user, client } = await identity.resolveSession();
  const viewerId = user?.id ?? null;
  const follow = await createFollowsService().viewerState(viewerId, member.id);
  // Drafts and scheduled posts belong to this viewer alone, so they are read
  // with the viewer's own client and never enter the cached public profile.
  const ownUnpublished =
    viewerId === member.id ? await loadOwnUnpublishedPosts(client, member.id) : [];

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
            {/* Your own last seen is a stale fact about you while you are on the
                app: keep the live presence dot on the avatar, drop the stamp. */}
            {follow.state === 'self' ? null : (
              <LastSeenLine
                labels={LAST_SEEN_LABELS}
                lastSeenAt={member.last_seen_at ?? null}
                gender={member.gender ?? null}
                className="mt-0.5 text-center text-sm"
              />
            )}
            <FollowBadge state={follow.state} followsYou={follow.followsYou} />
            <FollowCountsBar
              username={member.username}
              counts={follow.counts}
              isOwner={follow.state === 'self'}
            />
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
              the same relationship counted. */}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <FollowButton
                username={member.username}
                name={member.name}
                memberId={member.id}
                initialState={follow.state}
                signedIn={Boolean(viewerId)}
                size="md"
              />
              <MemberChatCta
                username={member.username}
                isSelf={follow.state === 'self'}
                signedIn={Boolean(viewerId)}
              />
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

          {ownUnpublished.length === 0 && posts.length === 0 ? (
            <EmptyState
              icon={FileText}
              variant="card"
              title={PROFILE_COPY.emptyTitle}
              description={PROFILE_COPY.emptyBody.replace('{name}', name)}
            />
          ) : (
            <div className="flex flex-col gap-6">
              {ownUnpublished.length > 0 && <OwnUnpublishedPosts posts={ownUnpublished} />}
              {posts.map((post, index) => (
                <div key={post.id} data-visual={index === 0 ? 'profile-first-post' : undefined}>
                  <PostCard post={post} index={index} showPinned />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
