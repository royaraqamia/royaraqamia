'use client';
import '@/app/account/app.css';

import { AccountFrame } from '../../screens/account-frame';
import { MemoryView } from '@/frontend/ui/account/memory-view';

/** `/account/memory`: what the assistant remembers, from the sensitive device tier (#2593). */
export function AccountMemoryDocument() {
  return (
    <AccountFrame>
      <MemoryView />
    </AccountFrame>
  );
}
