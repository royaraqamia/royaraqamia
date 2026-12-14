import type { ChatPeer } from '@/shared/contracts/chat';
import type { PublicUser } from '@/shared/contracts/users';

/**
 * The directory's public row, projected onto the shape the chat doors speak
 * (#2506).
 *
 * A plain function in its own module, not an export of the view: a `'use client'`
 * module's exports are client references, and the server page that builds the
 * walk's roster has to call this one. Both the page and the app document import
 * it here, so the projection is one implementation.
 */
export function toChatPeer(member: PublicUser): ChatPeer {
  return {
    id: member.id,
    username: member.username,
    name: member.name,
    avatarUrl: member.avatar_url,
    verified: member.verified,
  };
}
