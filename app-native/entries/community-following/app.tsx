'use client';

import { AppProviders } from '../../app-providers';
import { CommunityFrame } from '@/app/community/_components/community-frame';
import {
  CommunityFollowingPageView,
  type CommunityFollowingFeed,
} from '@/app/community/_components/community-following-page';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { GUEST_IDENTITY } from '@/frontend/shared/local-store/identity';
import { request } from '@/frontend/transport/http';
import type { PublicUser } from '@/shared/contracts/users';

interface MembersPage {
  members: PublicUser[];
  nextCursor: string | null;
}

interface FollowingAnswer extends CommunityFollowingFeed {
  followingCount: number;
}

function readFollowing(signal?: AbortSignal): Promise<FollowingAnswer> {
  return request<FollowingAnswer>('/api/community/following', { signal });
}

function readMembers(signal?: AbortSignal): Promise<MembersPage> {
  return request<MembersPage>('/api/community/members', { signal });
}

/** `/community/following`: the site's personal feed, from the device tier (#2506). */
export function CommunityFollowingDocument() {
  return (
    <AppProviders>
      <CommunityFollowingScreen />
    </AppProviders>
  );
}

function CommunityFollowingScreen() {
  const { identity } = useLocalIdentity();
  const feed = useCachedRead<FollowingAnswer>({
    identity,
    key: 'community:following:first',
    read: readFollowing,
    sensitive: true,
    revalidateOn: ['mount', 'focus', 'online'],
  });
  const roster = useCachedRead<MembersPage>({
    identity: GUEST_IDENTITY,
    key: 'community:members:following',
    read: readMembers,
  });

  const data = feed.data;
  const feedFailure =
    feed.failed && !feed.data ? (
      <ReadFailureNotice
        failure={toReadFailure(feed.error, READ_FAILURE_COPY.title)}
        onRetry={() => void feed.refresh()}
      />
    ) : undefined;

  return (
    <CommunityFrame>
      <CommunityFollowingPageView
        feed={
          data
            ? { posts: data.posts, nextCursor: data.nextCursor, signedIn: data.signedIn }
            : { posts: [], nextCursor: null, signedIn: false }
        }
        followingCount={data?.followingCount ?? 0}
        members={roster.data?.members ?? []}
        membersNextCursor={roster.data?.nextCursor ?? null}
        query=""
        cursor={null}
        feedFailure={feedFailure}
      />
    </CommunityFrame>
  );
}
