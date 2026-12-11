'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MessageSquarePlus } from 'lucide-react';

import { useSession } from '@/frontend/state/session-provider';

import { NEW_CHAT_PICKER_COPY } from './new-chat-picker-copy';

/**
 * The Chats list's one create action (ADR-0234's 2026-12-11 amendment).
 *
 * It wears the community compose button's exact look (`compose-fab-btn`), so the
 * site has one floating primary action rather than one per product, and it sits
 * in the inline-end corner — the physical left on this RTL site — opposite the
 * assistant's door, which `/chats` suppresses anyway. A guest never sees it: the
 * destination is a member surface, and the list already answers a guest with its
 * own sign-in card.
 *
 * A navigation is a link, not a button with a router push: the href is real, the
 * route is prefetched when the pointer or focus arrives, and the tap finds the
 * page in the router's cache. The route is asked for on intent because the FAB
 * is in every Chats screen's viewport, and a prefetch there would download the
 * picker's document for a member who only meant to read their messages (#2260).
 */
export function ChatsNewFab() {
  const router = useRouter();
  const { user, isLoading } = useSession();

  // No flash of a member-only control on the list's first paint, and none for a
  // guest whose session has already resolved.
  if (isLoading || !user) return null;

  return (
    <Link
      href="/chats/start"
      prefetch={false}
      onPointerEnter={() => router.prefetch('/chats/start')}
      onPointerDown={() => router.prefetch('/chats/start')}
      onFocus={() => router.prefetch('/chats/start')}
      aria-label={NEW_CHAT_PICKER_COPY.title}
      className="compose-fab-btn visible group"
    >
      <MessageSquarePlus
        aria-hidden="true"
        className="size-6 transition-transform duration-200 ease-out group-hover:scale-110"
      />
    </Link>
  );
}
