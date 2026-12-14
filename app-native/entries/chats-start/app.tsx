'use client';

import { useMemo } from 'react';

import { AppProviders } from '../../app-providers';
import { ChatStartPageView } from '@/frontend/ui/chats/chat-start-page-view';
import { toChatPeer } from '@/frontend/ui/chats/chat-peer';
import { ReadFailureNotice, toReadFailure } from '@/frontend/ui/shared/read-failure';
import { READ_FAILURE_COPY } from '@/frontend/ui/shared/read-failure-copy';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { request } from '@/frontend/transport/http';
import type { PublicUser } from '@/shared/contracts/users';

interface MembersPage {
  members: PublicUser[];
  nextCursor: string | null;
}

function readMembers(signal?: AbortSignal): Promise<PublicUser[]> {
  return request<MembersPage>('/api/community/members', { signal }).then((page) => page.members);
}

/** `/chats/start`: the site's picker, fed the directory from the device (#2506). */
export function ChatsStartDocument() {
  return (
    <AppProviders>
      <ChatStartScreen />
    </AppProviders>
  );
}

function ChatStartScreen() {
  const { identity } = useLocalIdentity();
  const roster = useCachedRead<PublicUser[]>({
    identity,
    key: 'community:members:chat-start',
    read: readMembers,
  });
  const peers = useMemo(() => (roster.data ?? []).map(toChatPeer), [roster.data]);
  const failure =
    roster.failed && !roster.data ? (
      <ReadFailureNotice
        failure={toReadFailure(roster.error, READ_FAILURE_COPY.title)}
        onRetry={() => void roster.refresh()}
      />
    ) : undefined;

  return <ChatStartPageView members={peers} failure={failure} />;
}
