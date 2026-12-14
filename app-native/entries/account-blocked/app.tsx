'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { BlockedMembersView } from '@/frontend/ui/account/blocked-members-view';

/** `/account/blocked`: the account's blocked members (#2507). */
export function AccountBlockedDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <BlockedMembersView />
      </AccountFrame>
    </AppProviders>
  );
}
