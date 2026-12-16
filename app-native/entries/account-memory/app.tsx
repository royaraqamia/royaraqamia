'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { MemoryView } from '@/frontend/ui/account/memory-view';

/** `/account/memory`: what the assistant remembers, from the sensitive device tier (#2593). */
export function AccountMemoryDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <MemoryView />
      </AccountFrame>
    </AppProviders>
  );
}
