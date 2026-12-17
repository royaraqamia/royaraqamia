'use client';
import '@/app/linksnap/app.css';

import { UnlockLinkForm } from '@/frontend/ui/linksnap/unlock-link-form';

/** `/linksnap/unlock/[code]`: the shell, and the unlock stays live (#2510). */
export function LinksnapUnlockDocument({ code }: { code: string }) {
  return <UnlockLinkForm code={code} />;
}
