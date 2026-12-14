import type { Metadata } from 'next';

import { NewChatPageView } from '@/frontend/ui/chats/new-chat-page-view';

export const metadata: Metadata = {
  title: 'محادثة',
  description: 'ابدأ محادثة مع عضو.',
  robots: { index: false, follow: false },
};

/**
 * A data-free shell since ADR-0244's 2026-12-08 amendment: the member, the
 * `?to=` handle and the thread this pair already has are all read on the client
 * with the session's own client. The document prerenders and the router can
 * prefetch it whole; it stays out of the service worker's precache list for the
 * same reason as `/chats`, and the worker stores it at runtime instead.
 */
export default function NewChatPage() {
  return <NewChatPageView />;
}
