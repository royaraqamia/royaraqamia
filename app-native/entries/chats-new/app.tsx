'use client';
import '@/app/chats/app.css';

import { NewChatPageView } from '@/frontend/ui/chats/new-chat-page-view';

/** `/chats/new`: the site's request screen, drawn by its own component (#2506). */
export function NewChatDocument() {
  return <NewChatPageView />;
}
