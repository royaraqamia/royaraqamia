'use client';
import '@/app/scan/app.css';

import { PlainFrame } from '../../page-frame';
import { ScanPage } from '@/frontend/ui/scan/scan-page';

/** `/scan`: the scanner owns no server surface (ADR-0034), so the page is everything. */
export function ScanDocument() {
  return (
    <PlainFrame>
      <ScanPage />
    </PlainFrame>
  );
}
