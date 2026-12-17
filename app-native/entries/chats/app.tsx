'use client';
import '@/app/chats/app.css';

import { ChatsPageView } from '@/frontend/ui/chats/chats-page-view';

/** `/chats`: the site's conversation list, drawn by its own component (#2506). */
export function ChatsDocument() {
  return <ChatsPageView />;
}
