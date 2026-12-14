'use client';

import { AppProviders } from '../../app-providers';
import { AccountFrame } from '../../screens/account-frame';
import { MyLinksView } from '@/frontend/ui/account/my-links-view';
import { MotionRoot } from '@/frontend/ui/MotionRoot';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';

/** `/account/links`: the account's shortened links and analytics (#2507). */
export function AccountLinksDocument() {
  return (
    <AppProviders>
      <AccountFrame>
        <div className="space-y-6">
          <header className="mb-10 text-center">
            <SectionTitle as="h1">
              <SectionTitleHighlight>الرَّوابط المختصَرة</SectionTitleHighlight>
            </SectionTitle>
          </header>

          <MotionRoot>
            <MyLinksView />
          </MotionRoot>
        </div>
      </AccountFrame>
    </AppProviders>
  );
}
