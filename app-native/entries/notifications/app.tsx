'use client';

import { AppProviders } from '../../app-providers';
import { NotificationsView } from '@/frontend/ui/notifications/notifications-view';

/** `/notifications`: the site's alerts feed, drawn by its own component (#2506). */
export function NotificationsDocument() {
  return (
    <AppProviders>
      <NotificationsView />
    </AppProviders>
  );
}
