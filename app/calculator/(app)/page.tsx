import type { Metadata } from 'next';

import { CalculatorSurface } from '@/frontend/ui/calculator/calculator-surface';

export const metadata: Metadata = {
  title: 'الحاسبة',
  description: 'حاسبة سريعة تعمل بلا اتصال: حساب عادي وعلمي بدقَّة كاملة، مع سجلٍّ وذاكرة على جهازك.',
  alternates: { canonical: '/calculator' },
};

/**
 * The page is a cached, data-free shell (ADR-0073): the calculator keeps its
 * history and memory in the device's storage, so the document is identical for
 * a guest and an account.
 */
export default function CalculatorPage() {
  return <CalculatorSurface />;
}
