'use client';

import { AppProviders } from '../../app-providers';
import { ProfileFrame } from '@/app/u/_components/profile-frame';
import { ProfileView } from '@/app/u/[username]/profile-view';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { ApiError, request } from '@/frontend/transport/http';
import type { CommunityMemberResponse } from '@/shared/contracts/community';

/** Handles may be Arabic, so the segment is percent-encoded; accept both. */
function decodeHandle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function readProfile(handle: string, signal?: AbortSignal): Promise<CommunityMemberResponse> {
  return request<CommunityMemberResponse>(`/api/u/${encodeURIComponent(handle)}`, { signal });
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
  const profile = useCachedRead<CommunityMemberResponse>({
    identity,
    key: `profile:${handle}`,
    read: (signal) => readProfile(handle, signal),
  });

  if (!profile.data) {
    const missing = profile.error instanceof ApiError && profile.error.status === 404;
    return (
      <ProfileFrame>
        {missing ? (
          <ProfileView member={null} posts={[]} counts={{ followers: 0, following: 0 }} />
        ) : profile.failed ? (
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
