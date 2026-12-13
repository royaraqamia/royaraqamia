import type { Metadata } from 'next';

import { ChatsPanel } from '@/frontend/ui/chats/chats-panel';
import { ChatsNewFab } from '@/frontend/ui/chats/chats-new-fab';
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
 * so the document is a data-free shell and prerenders (ADR-0244, amended
 * 2026-12-08). The router can prefetch it whole; the bar's own link asks for it
 * on intent rather than in every primary screen's viewport, so no other page
 * pays for this list's client graph. It is deliberately kept out of the service
 * worker's precache list — that slot is `/verify`'s — so the worker still stores
 * the document at runtime after the first visit; the chats row in
 * `perf/surfaces.json` records why.
 *
 * The same shell is a public edge document (ADR-0187's 2026-12-13 amendment,
 * `edge: "public"` on the chats row): a guest and a member receive identical
 * bytes, and the rows arrive from `/api/chats/…`, so the public-document Cache
 * Rule matches this exact path while `/chats/[id]` and `/chats/new` stay out of
 * it. Before that, every Chats tab open paid a 213–396 ms origin round trip
 * against a 28–47 ms edge hit (#2451).
 */
export default function ChatsPage() {
  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:px-6">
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
