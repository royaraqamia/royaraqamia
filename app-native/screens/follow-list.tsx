'use client';

import { useCallback } from 'react';
import { Users } from 'lucide-react';

import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { FollowListView } from '@/app/u/[username]/_components/follow-list-view';
import { PROFILE_COPY } from '@/app/u/[username]/profile-copy';
import { FOLLOW_COPY } from '@/frontend/ui/shared/follow-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { request } from '@/frontend/transport/http';
import { FOLLOW_LIST_PAGE_SIZE, type FollowListPage } from '@/shared/contracts/follows';

interface FollowListAnswer {
  success: true;
  kind: 'followers' | 'following';
  username: string;
  page: FollowListPage;
}

/**
 * The app's follower or following list (#2506).
 *
 * The site's page answers its own reads and redirects a guest to sign in; the
 * bundle cannot redirect into a server render, so it asks the same private read
 * (`/api/me/follows`) with the device tier and draws the site's own list
 * component. The two decisions the page makes in `notFound`/`redirect` are made
 * here instead: a guest is invited to sign in, and a handle that is not the
 * caller's is the site's not-found copy.
 *
 * A private list belongs to one account, so the read is `sensitive` (out of the
 * shared synchronous snapshot) and gated on `hasSession`: a remembered identity
 * with no live credential paints no rows and sends no request (ADR-0268).
 */
export function FollowListScreen({
  kind,
  handle,
  page,
}: {
  kind: 'followers' | 'following';
  handle: string;
  page: number;
}) {
  const { identity, hasSession, isUnconfirmed, isLoading } = useLocalIdentity();
  const read = useCallback(
    (signal?: AbortSignal) =>
      request<FollowListAnswer>(`/api/me/follows?kind=${kind}&page=${page}`, { signal }),
    [kind, page]
  );
  const list = useCachedRead<FollowListAnswer>({
    identity,
    key: `follows:${kind}:${page}`,
    read,
    enabled: !isLoading && (hasSession || isUnconfirmed),
    sensitive: true,
  });

  if (isLoading) return null;

  if (!hasSession && !isUnconfirmed) {
    return (
      <EmptyState
        icon={Users}
        variant="card"
        title={FOLLOW_COPY.listPrivate}
        action={
          <SignInCta
            href={`/auth/login?redirect=${encodeURIComponent(
              `/u/${encodeURIComponent(handle)}/${kind}`
            )}`}
          />
        }
      />
    );
  }

  if (list.data) {
    if (list.data.username !== handle) {
      return (
        <EmptyState
          icon={Users}
          variant="card"
          title={PROFILE_COPY.notFoundTitle}
          description={PROFILE_COPY.notFoundBody}
        />
      );
    }

    return (
      <FollowListView
        kind={kind}
        members={list.data.page.members}
        total={list.data.page.total}
        page={page}
        pageSize={FOLLOW_LIST_PAGE_SIZE}
      />
    );
  }

  if (list.failed) {
    return (
      <ReadFailureNotice
        failure={toReadFailure(list.error, READ_FAILURE_COPY.title)}
        onRetry={() => void list.refresh()}
      />
    );
  }

  return null;
}
