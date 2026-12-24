'use client';

import { CloudOff, LogIn } from 'lucide-react';
import { useBookingFlow } from '@/frontend/state/consultation/use-booking-flow';
import { useSession } from '@/frontend/state/session-provider';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { BookingSummary } from '@/frontend/ui/consultation/booking-summary';
import { BookingWizard } from '@/frontend/ui/consultation/booking-wizard';
import { LeadSuccessPanel } from '@/frontend/ui/shared/lead-success-panel';
import { consultationBookingScope } from './consultation-screen-scope';

/**
 * The booking page is a cached shell (#450): packages are a client read on the
 * never-cache `/api/consultation` prefix, and the only thing the server used to
 * decide — whether a session exists — is the session provider's answer, which
 * keeps the sign-in hint out of the cached document entirely.
 */
export function ConsultationBookingPage() {
  const flow = useBookingFlow();
  const { user, isLoading } = useSession();
  useScreenScope(consultationBookingScope(flow.step, flow.selectedPackage?.id ?? null));
  const isAuthenticated = Boolean(user);

  if (!flow.createdBooking) {
    return (
      <div className="space-y-8">
        <BookingSummary packages={flow.packages} />

        {/* Signing in is optional — an anonymous booking still works. The
            notice only sets the expectation that editing later needs an account.
            Held until the session answers, so a signed-in visitor never sees the
            guest hint flash on a cached shell. */}
        {!isLoading && !isAuthenticated && (
          <div className="rounded-2xl border border-border/60 bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
            <p>
              <LogIn className="me-1.5 -mt-0.5 inline size-4 align-middle" aria-hidden="true" />
              سجِّل الدُّخول قبل الإرسال إن أردتَّ تعديل طلبك لاحقًا.{' '}
              <a
                href="/auth/login?redirect=/consultation/book"
                className="font-bold text-primary hover:underline underline-offset-4"
              >
                تسجيل الدُّخول
              </a>
            </p>
          </div>
        )}

        {/* Consultation Booking reserves a scarce Availability Slot against a
            live conflict check, so it stays online-only and never queues
            (ADR-0031). Offline, it says so plainly rather than failing. */}
        {!flow.online && (
          <div
            role="status"
            aria-live="polite"
            data-visual="consultation-offline"
            className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-950 dark:text-amber-200"
          >
            <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              الحجز يحتاج اتصالًا بالإنترنت لتأكيد الموعد المتاح. يمكنك الاطِّلاع على الباقات
              والمواعيد، ثم إتمام الحجز عند عودة الاتصال.
            </p>
          </div>
        )}

        <section aria-label="حجز جديد">
          <BookingWizard flow={flow} />
        </section>
      </div>
    );
  }

  return (
    <LeadSuccessPanel
      referenceCode={flow.createdBooking.referenceCode}
      isAuthenticated={isAuthenticated}
      onStartOver={flow.startOver}
      message="احتفظ برقم الطَّلب أدناه — سنُراجع طلبك ونتواصل معك عبر واتساب لتأكيد الحجز وإتمام الدَّفع إن شاء الله."
    />
  );
}
