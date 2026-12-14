'use client';

import { AppProviders } from '../../app-providers';
import { ChatsPageView } from '@/frontend/ui/chats/chats-page-view';

/** `/chats`: the site's conversation list, drawn by its own component (#2506). */
export function ChatsDocument() {
  return (
    <AppProviders>
      <ChatsPageView />
    </AppProviders>
  );
}
