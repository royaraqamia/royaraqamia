'use client';
import '@/app/account/app.css';

import { AccountFrame } from '../../screens/account-frame';
import { PlanView } from '@/frontend/ui/account/plan-view';

/** `/account/plan`: the member's plan and activation history (#2507). */
export function AccountPlanDocument() {
  return (
    <AccountFrame>
      <PlanView />
    </AccountFrame>
  );
}
