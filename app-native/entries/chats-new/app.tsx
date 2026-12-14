'use client';

import { AppProviders } from '../../app-providers';
import { NewChatPageView } from '@/frontend/ui/chats/new-chat-page-view';

/** `/chats/new`: the site's request screen, drawn by its own component (#2506). */
export function NewChatDocument() {
  return (
    <AppProviders>
      <NewChatPageView />
    </AppProviders>
  );
}
