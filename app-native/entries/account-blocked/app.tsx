'use client';
import '@/app/account/app.css';

import { AccountFrame } from '../../screens/account-frame';
import { BlockedMembersView } from '@/frontend/ui/account/blocked-members-view';

/** `/account/blocked`: the account's blocked members (#2507). */
export function AccountBlockedDocument() {
  return (
    <AccountFrame>
      <BlockedMembersView />
    </AccountFrame>
  );
}
