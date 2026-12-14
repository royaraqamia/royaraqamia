import type { Metadata } from 'next';

import { ChatThreadPageView } from '@/frontend/ui/chats/chat-thread-page-view';

export const metadata: Metadata = {
  title: 'محادثة',
  description: 'محادثة في رؤيَة رَقَميَّة.',
  robots: { index: false, follow: false },
};

/**
 * A conversation is account-scoped and answered per request: the thread is read
 * on the client, where the session's own client is the reader RLS expects. The
 * route is a data-free shell, like the account area's pages.
 *
 * The thread stays per request rather than prerendered (ADR-0244's 2026-12-08
 * amendment): the address names a conversation, and Next cannot prerender an
 * arbitrary dynamic segment without enumerating every id. The list's rows carry
 * `prefetch={true}` from the first pointer or focus, so the full route is
 * already on its way when the tap lands, and the client snapshot paints the last
 * opened thread from the first frame (#1033).
 *
 * The page is the surface's whole height, and it does not scroll: the thread's
 * own header and composer are its two fixed edges and only the messages move —
 * WhatsApp and Telegram's shape, at every width (#1021). `dvh` is what makes a
 * phone's collapsing URL bar and its on-screen keyboard shrink the surface
 * instead of drawing the composer underneath them, and the keyboard cover it
 * subtracts is Safari's, which shrinks only the visual viewport
 * (`frontend/ui/shared/keyboard-inset.ts`).
 */
export const dynamic = 'force-dynamic';

export default async function ChatThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <ChatThreadPageView conversationId={id} />;
}
