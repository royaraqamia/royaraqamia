'use client';

import { AppProviders } from '../../app-providers';
import { ProfileFrame } from '@/app/u/_components/profile-frame';
import { ProfileView } from '@/app/u/[username]/profile-view';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { request } from '@/frontend/transport/http';
import type { CommunityMemberResponse } from '@/shared/contracts/community';
import type { FollowCounts } from '@/shared/contracts/follows';

/** Handles may be Arabic, so the segment is percent-encoded; accept both. */
function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The route's body plus the two public numbers. `counts` is read here rather
 * than added to `CommunityMemberResponseSchema`: the shared contract is what the
 * Kotlin ports decode, and an optional field there is weight the site's own
 * routes do not read. The app's screen is the one caller (#2506).
 */
type ProfileAnswer = CommunityMemberResponse & { counts?: FollowCounts };

function readProfile(handle: string, signal?: AbortSignal): Promise<ProfileAnswer> {
  return request<ProfileAnswer>(`/api/u/${encodeURIComponent(handle)}`, { signal });
}

/** `/u/[username]`: the site's profile, fed by the device tier (#2506). */
export function ProfileDocument({ handle }: { handle: string }) {
  return (
    <AppProviders>
      <ProfileScreen handle={decodeHandle(handle)} />
    </AppProviders>
  );
}

function ProfileScreen({ handle }: { handle: string }) {
  const { identity } = useLocalIdentity();
  const profile = useCachedRead<ProfileAnswer>({
    identity,
    key: `profile:${handle}`,
    read: (signal) => readProfile(handle, signal),
  });

  if (!profile.data) {
    return (
      <ProfileFrame>
        {profile.failed ? (
          <ReadFailureNotice
            failure={toReadFailure(profile.error, READ_FAILURE_COPY.title)}
            onRetry={() => void profile.refresh()}
          />
        ) : null}
      </ProfileFrame>
    );
  }

  return (
    <ProfileFrame>
      <ProfileView
        member={profile.data.member}
        posts={profile.data.posts}
        counts={profile.data.counts ?? { followers: 0, following: 0 }}
      />
    </ProfileFrame>
  );
}
