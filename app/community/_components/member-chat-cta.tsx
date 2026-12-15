'use client';

import { MessageCta } from '@/frontend/ui/shared/message-cta';
import { identityUserId } from '@/frontend/shared/local-store/identity';
import { useSignInPrompt } from '@/frontend/ui/shared/use-sign-in-prompt';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';

import { PROFILE_CHAT_COPY } from './profile-chat-copy';

/**
 * The «راسلني» link on a public profile: the single way into a
 * member-to-member conversation now that the Chats tab has no picker (#1860).
 *
 * A member has nothing to say to themselves, so the button is absent on their
 * own page. That used to be decided by the server render, which read the
 * viewer's standing for the follow control anyway. The document is public now
 * (ADR-0255's 2026-12-13 amendment), so the two answers come from the session
 * this device already holds: a guest gets the button and the site's sign-in
 * prompt, a member gets the link, and the owner gets nothing.
 *
 * While the session is still resolving the door draws its own footprint and no
 * label - the alternative is a door that appears on the owner's page and then
 * disappears, which #1375 asked us to stop doing.
 */
export function MemberChatCta({ username, memberId }: { username: string; memberId: string }) {
  const { requireSignIn, dialog } = useSignInPrompt();
  const { identity, sessionUserId, hasSession, isUnconfirmed, isLoading } = useLocalIdentity();
  const viewerId = sessionUserId ?? (isUnconfirmed ? identityUserId(identity) : null);

  const chatHref = `/chats/new?to=${encodeURIComponent(username)}`;

  if (isLoading) {
    return (
      <span
        aria-hidden="true"
        data-visual="profile-chat-pending"
        className="inline-block h-11 w-20 animate-pulse rounded-full bg-muted"
      />
    );
  }

  if (viewerId === memberId) return null;

  if (!hasSession && !isUnconfirmed) {
    return (
      <>
        <MessageCta label={PROFILE_CHAT_COPY.message} onClick={() => requireSignIn(chatHref)} />
        {dialog}
      </>
    );
  }

  return <MessageCta label={PROFILE_CHAT_COPY.message} href={chatHref} />;
}
