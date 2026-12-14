'use client';

import { AppProviders } from '../../app-providers';
import { ChatThreadPageView } from '@/frontend/ui/chats/chat-thread-page-view';

/**
 * `/chats/[id]`: the site's thread surface, drawn by its own component (#2506).
 * The thread paints the last rows it had from the Local Store snapshot and a
 * send queues in the outbox until the drain runs (`useChatThread`, ADR-0029).
 */
export function ChatThreadDocument({ conversationId }: { conversationId: string }) {
  return (
    <AppProviders>
      <ChatThreadPageView conversationId={conversationId} />
    </AppProviders>
  );
}
