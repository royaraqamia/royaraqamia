'use client';

import { Suspense } from 'react';

import { ChatThreadView } from './chat-thread-view';
import { LoadingThread } from '@/frontend/ui/shared/loading-skeletons';

/** What the route paints while the thread's chunk resolves: the thread's shape. */
function ThreadFallback() {
  return <LoadingThread label="جاري التَّحميل..." />;
}

/**
 * One conversation's surface, shared by `app/chats/[id]/page.tsx` and the app's
 * thread document (#2506).
 *
 * The page is the surface's whole height and does not scroll: the thread's own
 * header and composer are its two fixed edges and only the messages move —
 * WhatsApp and Telegram's shape, at every width (#1021). `dvh` is what makes a
 * phone's collapsing URL bar and its on-screen keyboard shrink the surface
 * instead of drawing the composer underneath them.
 */
export function ChatThreadPageView({ conversationId }: { conversationId: string }) {
  return (
    <main
      id="main-content"
      className="flex h-[calc(100dvh-var(--roy-keyboard-cover,0px))] w-full flex-col overflow-hidden pb-0 pt-[var(--roy-safe-top)] sm:mx-auto sm:max-w-3xl sm:p-6"
    >
      <Suspense fallback={<ThreadFallback />}>
        <ChatThreadView conversationId={conversationId} />
      </Suspense>
    </main>
  );
}
