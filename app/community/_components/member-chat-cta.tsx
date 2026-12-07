'use client';

import { MessageCta } from '@/frontend/ui/shared/message-cta';
import { useSignInPrompt } from '@/frontend/ui/shared/use-sign-in-prompt';

import { PROFILE_CHAT_COPY } from './profile-chat-copy';

/**
 * The «راسلني» link on a public profile: the single way into a
 * member-to-member conversation now that the Chats tab has no picker (#1860).
 *
 * A member has nothing to say to themselves, so the button is absent on their
 * own page. The page knows: it resolves the viewer's standing with this member
 * for the follow control anyway, and hands the answer down. So the decision is
 * in the first paint — no session to wait on, and nothing that appears and then
 * disappears once `/api/me` answers (#1375).
 *
 * A guest gets the same button, and pressing it opens the site's sign-in prompt
 * with this member's chat as the destination — the visitor stays on the profile
 * instead of being bounced through a route that would only ask the same
 * question (#1500).
 */
export function MemberChatCta({
  username,
  isSelf,
  signedIn,
}: {
  username: string;
  isSelf: boolean;
  /** Resolved by the page, so the button never waits on a session to decide. */
  signedIn: boolean;
}) {
  const { requireSignIn, dialog } = useSignInPrompt();

  if (isSelf) return null;

  const chatHref = `/chats/new?to=${encodeURIComponent(username)}`;

  if (!signedIn) {
    return (
      <>
        <MessageCta label={PROFILE_CHAT_COPY.message} onClick={() => requireSignIn(chatHref)} />
        {dialog}
      </>
    );
  }

  return <MessageCta label={PROFILE_CHAT_COPY.message} href={chatHref} />;
}
