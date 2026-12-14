'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { NewsPreferences } from '@/frontend/ui/account/news-preferences';
import { NewsPrivateSources } from '@/frontend/ui/account/news-private-sources';

/** `/account/news`: the digest's source preferences and the member's own feeds (#2507). */
export function AccountNewsDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <div className="space-y-6">
          <NewsPreferences />

          <div className="border-t border-border/50 pt-6">
            <NewsPrivateSources />
          </div>
        </div>
      </AccountFrame>
    </AppProviders>
  );
}
