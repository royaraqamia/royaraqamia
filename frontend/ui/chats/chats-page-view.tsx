'use client';

import { ChatsPanel } from './chats-panel';
import { ChatsNewFab } from './chats-new-fab';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';

/**
 * The conversation list, drawn by the site's page and the app's document (#2506).
 *
 * One view, two renderers: `app/chats/page.tsx` is its shell on the web, and
 * `app-native/entries/chats` mounts the same component. Copying this markup into
 * the app target would be the port ADR-0281 rejects.
 */
export function ChatsPageView() {
  return (
    <main
      id="main-content"
      className="mx-auto min-h-[var(--roy-page-height)] w-full max-w-3xl bg-background px-4 pb-16 pt-6 text-foreground sm:px-6"
    >
      <header className="mb-8 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>المحادثات</SectionTitleHighlight>
        </SectionTitle>
      </header>
      <ChatsPanel />
      <ChatsNewFab />
    </main>
  );
}
