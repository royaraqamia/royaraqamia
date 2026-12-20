import type { Metadata } from 'next';

import { NotificationsView } from '@/frontend/ui/notifications/notifications-view';

export const metadata: Metadata = {
  title: 'الإشعارات',
  description: 'تنبيهاتك وإشعاراتك في رؤيَة رَقَميَّة.',
  robots: { index: false, follow: false },
};

/**
 * Open to guests on purpose, like the bell that links here: the page renders a
 * sign-in prompt in place of the feed, so a shared or bookmarked link still
 * explains itself instead of bouncing to `/auth/login`.
 *
 * The page is the alerts feed alone since ADR-0244: conversations are the Chats
 * destination at `/chats`, and the `?tab=` addresses the old split answered are
 * temporary redirects in `proxy.ts`. The feed is fetched on the client, so the
 * document is still rendered per request.
 *
 * Rendered per request, on purpose. The document is identical for everyone, but
 * the precache list is a measured budget (ADR-0071) with a hard cap, and spending
 * a shell slot on a page that has nothing to show offline pushes `/verify` — the
 * link printed on physical certificates — out of the tail. The worker still
 * caches this document at runtime (stale-while-revalidate), so a second open
 * paints immediately; the first one is the only fetch.
 */
export const dynamic = 'force-dynamic';

export default function NotificationsPage() {
  return <NotificationsView />;
}
