'use client';

import { AppProviders } from '../../app-providers';
import { CommunityFrame } from '@/app/community/_components/community-frame';
import { CommunityHubPageView } from '@/app/community/_components/community-hub-page';
import type { IndexData } from '@/app/community/_components/community-index-results.reducer';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { GUEST_IDENTITY } from '@/frontend/shared/local-store/identity';
import { request } from '@/frontend/transport/http';
import type { PublicUser } from '@/shared/contracts/users';

interface MembersPage {
  members: PublicUser[];
  nextCursor: string | null;
}

function readIndex(signal?: AbortSignal): Promise<IndexData> {
  return request<IndexData>('/api/community/index', { signal });
}

function readMembers(signal?: AbortSignal): Promise<MembersPage> {
  return request<MembersPage>('/api/community/members', { signal });
}

/** `/community`: the site's hub, fed by the device tier (#2506). */
export function CommunityDocument() {
  return (
    <AppProviders>
      <CommunityScreen />
    </AppProviders>
  );
}

function CommunityScreen() {
  // Public reads are shared across accounts: signing in must not hide the
  // public hub's last cached copy behind an empty account partition.
  const identity = GUEST_IDENTITY;
  const index = useCachedRead<IndexData>({
    identity,
    key: 'community:index:first',
    read: readIndex,
    revalidateOn: ['mount', 'focus', 'online'],
  });
  const roster = useCachedRead<MembersPage>({
    identity,
    key: 'community:members:hub',
    read: readMembers,
  });

  const feedFailure =
    index.failed && !index.data ? (
      <ReadFailureNotice
        failure={toReadFailure(index.error, READ_FAILURE_COPY.title)}
        onRetry={() => void index.refresh()}
      />
    ) : undefined;

  return (
    <CommunityFrame>
      <CommunityHubPageView
        posts={index.data?.posts ?? []}
        nextCursor={index.data?.nextCursor ?? null}
        members={roster.data?.members ?? []}
        membersNextCursor={roster.data?.nextCursor ?? null}
        feedFailure={feedFailure}
      />
    </CommunityFrame>
  );
}
