'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { AccountView } from '@/frontend/ui/account/account-view';

/** `/account`: the site's account screen, drawn by its own component (#2507). */
export function AccountDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <AccountView />
      </AccountFrame>
    </AppProviders>
  );
}
