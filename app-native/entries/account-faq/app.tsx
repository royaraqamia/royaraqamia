'use client';
import '@/app/account/app.css';

import { AccountFrame } from '../../screens/account-frame';
import { AccountFaqView } from '@/frontend/ui/account/faq-view';

/** `/account/faq`: the account's public questions and answers (#2507). */
export function AccountFaqDocument() {
  return (
    <AccountFrame>
      <AccountFaqView />
    </AccountFrame>
  );
}
