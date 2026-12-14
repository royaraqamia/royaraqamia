'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { PlanView } from '@/frontend/ui/account/plan-view';

/** `/account/plan`: the member's plan and activation history (#2507). */
export function AccountPlanDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <PlanView />
      </AccountFrame>
    </AppProviders>
  );
}
