'use client';

import { Suspense } from 'react';

import { NewChatView } from './new-chat-view';
import { LoadingThread } from '@/frontend/ui/shared/loading-skeletons';

/**
 * What the route paints while the view's chunk resolves: the thread's own
 * fallback, because this screen is that surface before the request is sent.
 */
function NewChatFallback() {
  return <LoadingThread label="جاري التَّحميل..." />;
}

/**
 * The near-empty request screen every profile's «راسلني» opens, shared by
 * `app/chats/new/page.tsx` and the app's document (#2506).
 */
export function NewChatPageView() {
  return (
    <main
      id="main-content"
      className="flex h-[calc(100dvh-var(--roy-keyboard-cover,0px))] w-full flex-col overflow-hidden pb-0 pt-[var(--roy-safe-top)] sm:mx-auto sm:max-w-3xl sm:p-6"
    >
      <Suspense fallback={<NewChatFallback />}>
        <NewChatView />
      </Suspense>
    </main>
  );
}
