'use client';

import { NewChatPickerView } from './new-chat-picker-view';
import type { ChatPeer } from '@/shared/contracts/chat';
import type { PublicUser } from '@/shared/contracts/users';

/** The directory row, projected onto the shape the chat doors already speak. */
export function toChatPeer(member: PublicUser): ChatPeer {
  return {
    id: member.id,
    username: member.username,
    name: member.name,
    avatarUrl: member.avatar_url,
    verified: member.verified,
  };
}

/**
 * «محادثة جديدة», shared by `app/chats/start/page.tsx` and the app's document
 * (#2506).
 *
 * The page hands the picker the public visible-directory window its loader read;
 * the app's document hands it the same window from the device tier
 * (`/api/community/members`, ADR-0268). The frame and the picker are one
 * component, so the two cannot drift.
 */
export function ChatStartPageView({
  members,
  failure,
}: {
  members: ChatPeer[];
  /** A roster read that never reached the server with no device copy to paint. */
  failure?: React.ReactNode;
}) {
  return (
    <main
      id="main-content"
      className="flex h-[calc(100dvh-var(--roy-keyboard-cover,0px))] w-full flex-col overflow-hidden pb-0 pt-[var(--roy-safe-top)] sm:mx-auto sm:max-w-3xl sm:p-6"
    >
      {failure ?? <NewChatPickerView members={members} />}
    </main>
  );
}
