import type { Metadata } from 'next';

import { loadCommunityMembers } from '@/backend/loaders/community';
import { NEW_CHAT_PICKER_COPY } from '@/frontend/ui/chats/new-chat-picker-copy';
import { NewChatPickerView } from '@/frontend/ui/chats/new-chat-picker-view';
import type { ChatPeer } from '@/shared/contracts/chat';
import type { PublicUser } from '@/shared/contracts/users';

export const metadata: Metadata = {
  title: NEW_CHAT_PICKER_COPY.title,
  description: NEW_CHAT_PICKER_COPY.description,
  robots: { index: false, follow: false },
};

/**
 * The cached visible-directory window this page draws. It matches `/community`'s
 * roster window, so the two surfaces tell the same story about who is here.
 */
export const revalidate = 300;

/**
 * `/chats/start`: «محادثة جديدة», the two doors a conversation starts from
 * (ADR-0234's 2026-12-11 amendment).
 *
 * The people half is the visible directory the community already publishes, read
 * through the same cached loader rather than a second endpoint, so the document
 * prerenders with real rows and a member who opens the picker pays no directory
 * read. The list is one page of it; the authenticated member search answers the
 * rest when a word is not in the window. The team half is read on the client when
 * its tab is first opened, because it is per-member app state and a member who
 * writes to a person should not pay for it.
 *
 * The page is deliberately its own route, not a mode of `/chats/new`: that door
 * is a near-empty request screen that every profile's «راسلني» prefetches, and a
 * roster riding in its document is exactly the weight its gate refuses (#2279).
 *
 * Because that roster is the public one, the document is a public edge document
 * too (`edge: "public"` on the chats row, ADR-0187's 2026-12-13 amendment): the
 * public-document Cache Rule matches this exact path, never a `/chats/` prefix,
 * so `/chats/new` and `/chats/[id]` stay uncached (#2451).
 */
export default async function ChatStartPage() {
  const { members } = await loadCommunityMembers();

  return (
    <main
      id="main-content"
      className="flex h-[calc(100dvh-var(--roy-keyboard-cover,0px))] w-full flex-col overflow-hidden pb-0 pt-[var(--roy-safe-top)] sm:mx-auto sm:max-w-3xl sm:p-6"
    >
      <NewChatPickerView members={members.map(toChatPeer)} />
    </main>
  );
}

/** The directory row, projected onto the shape the chat doors already speak. */
function toChatPeer(member: PublicUser): ChatPeer {
  return {
    id: member.id,
    username: member.username,
    name: member.name,
    avatarUrl: member.avatar_url,
    verified: member.verified,
  };
}
