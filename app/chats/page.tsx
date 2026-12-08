import type { Metadata } from 'next';

import { ChatsPanel } from '@/frontend/ui/chats/chats-panel';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';

export const metadata: Metadata = {
  title: 'المحادثات',
  description: 'محادثاتك مع الأعضاء وفريق المساعدة في رؤيَة رَقَميَّة.',
  robots: { index: false, follow: false },
};

/**
 * The conversation list, a destination of its own since ADR-0244: the bar's
 * Chats tab opens here, and the notification centre keeps the alerts feed alone.
 * A thread is still a drill-down (`/chats/[id]`), where the frame drops the bar.
 *
 * The rows are account-scoped and read on the client, like the thread they open,
 * so the document is rendered per request and never precached — the chats
 * surface's own row in `perf/surfaces.json` records why.
 */
export const dynamic = 'force-dynamic';

export default function ChatsPage() {
  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:px-6">
      <header className="mb-8 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>المحادثات</SectionTitleHighlight>
        </SectionTitle>
      </header>
      <ChatsPanel />
    </main>
  );
}
