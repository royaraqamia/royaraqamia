'use client';

import { AppProviders } from '../../app-providers';
import { UnlockLinkForm } from '@/frontend/ui/linksnap/unlock-link-form';

/** `/linksnap/unlock/[code]`: the shell, and the unlock stays live (#2510). */
export function LinksnapUnlockDocument({ code }: { code: string }) {
  return (
    <AppProviders>
      <UnlockLinkForm code={code} />
    </AppProviders>
  );
}
