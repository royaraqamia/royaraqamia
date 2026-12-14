'use client';

import { AppProviders } from '../../app-providers';
import { PlainFrame } from '../../page-frame';
import { MotionRoot } from '@/frontend/ui/MotionRoot';
import { VerifyLiveClient } from '@/app/verify/[code]/verify-live-client';

/** `/verify/[code]`: the shell and a verdict that is always live (#2510). */
export function VerifyCodeDocument({ code }: { code: string }) {
  return (
    <AppProviders>
      <PlainFrame>
        <MotionRoot>
          <VerifyLiveClient code={code} />
        </MotionRoot>
      </PlainFrame>
    </AppProviders>
  );
}
