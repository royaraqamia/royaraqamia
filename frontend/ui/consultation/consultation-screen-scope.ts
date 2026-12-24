import type { ScreenScope } from '@/frontend/state/screen-scopes';
import type { BookingStep } from '@/frontend/state/consultation/use-booking-flow';

/**
 * What `/consultation/book` registers while the wizard is on screen (ADR-0181).
 *
 * The step is the wizard's own chip, and the chosen package is the record in
 * hand. The contact fields (name, phone, topic) are the member's own unsent
 * words, so the scope never passes them; with no allowlist row the contract
 * would refuse them anyway (decision 4).
 */
export function consultationBookingScope(step: BookingStep, packageId: string | null): ScreenScope {
  return {
    id: 'consultation.book',
    kind: 'screen',
    tab: step,
    focus: packageId ? { kind: 'package', id: packageId } : null,
  };
}
