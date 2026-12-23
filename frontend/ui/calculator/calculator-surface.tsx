'use client';

import '@/app/calculator/app.css';

import { CalculatorPageClient } from './calculator-page-client';

/**
 * The calculator surface, without the route frame: `/calculator` draws it in
 * its layout and the homepage strip draws it under the door's tab (ADR-0151).
 */
export function CalculatorSurface() {
  return <CalculatorPageClient />;
}
