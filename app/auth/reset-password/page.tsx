'use client';

import { Suspense, useReducer, useState, lazy } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CircleAlert, CircleCheck, ArrowLeft, Loader2 } from 'lucide-react';
import { resetPassword } from '@/frontend/api/auth';
import { Input } from '@/frontend/ui/primitives/input';
import { AuthCard } from '@/frontend/ui/auth/AuthCard';
import { authLink } from '@/frontend/ui/auth/auth-links';
import { HeroCtaButton } from '@/frontend/ui/shared/hero-cta-button';
import { tolerateChunkFailure } from '@/frontend/ui/shared/lazy-chunk';
import { NeedsConnection } from '@/frontend/ui/shared/needs-connection';
import { authSubmitReducer, INITIAL_AUTH_SUBMIT } from '../auth-submit.reducer';

const Turnstile = lazy(
  tolerateChunkFailure('Turnstile', () =>
    import('@/frontend/ui/shared/turnstile').then((m) => ({ default: m.Turnstile }))
  )
);

const isSuccessMessage = (msg: string) => msg.includes('تمَّ إرسال');

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const redirectTo = searchParams.get('redirect');
  const [{ message, offline, pending: isPending }, dispatch] = useReducer(
    authSubmitReducer,
    INITIAL_AUTH_SUBMIT
  );
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    dispatch({ type: 'submitStarted' });
    try {
      const formData = new FormData(event.currentTarget);
      const result = await resetPassword({
        email: formData.get('email') as string,
        redirectTo,
        turnstileToken: (formData.get('cf-turnstile-response') as string) || '',
      });
      dispatch({
        type: 'submitAnswered',
        message: result.message,
        offline: !result.ok && result.offline,
      });
    } finally {
      dispatch({ type: 'submitSettled' });
    }
  }

  return (
    <AuthCard
      title="إعادة تعيين كلمة المرور"
      description="أدخِل بريدك الإلكتروني وسنُرسل لك رابطًا لإعادة التَّعيين"
    >
      <form onSubmit={handleSubmit} className="space-y-5 sm:space-y-6">
        <div className="space-y-2 text-start">
          <label
            htmlFor="reset-email"
            className="block text-sm font-medium text-foreground/90 tracking-tight select-none"
          >
            البريد الإلكتروني
          </label>
          <Input
            id="reset-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="example@email.com"
            disabled={isPending}
            aria-describedby={message ? 'reset-message' : undefined}
            className="w-full h-11 px-3.5 text-sm bg-background/50 border-border/70 hover:border-border focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-safe duration-200 rounded-xl placeholder:text-muted-foreground/50 disabled:opacity-60 disabled:cursor-not-allowed"
          />
        </div>

        <div className="my-1 flex w-full justify-center overflow-x-auto py-1 sm:my-2">
          <Turnstile onToken={setTurnstileToken} />
        </div>

        <input type="hidden" name="cf-turnstile-response" value={turnstileToken ?? ''} />

        {offline ? (
          <NeedsConnection
            variant="inline"
            message="لم يصل طلب إعادة التَّعيين إلى الخادم. تحقَّق من اتِّصالك ثم أعد المحاولة."
          />
        ) : (
          message && (
            <div
              className={`flex items-start gap-3 p-3.5 rounded-xl border transition-safe duration-200 ${
                isSuccessMessage(message)
                  ? 'bg-success/10 border-success/20 text-success shadow-sm shadow-success/5'
                  : 'bg-destructive/10 border-destructive/20 text-destructive shadow-sm shadow-destructive/5'
              }`}
            >
              {isSuccessMessage(message) ? (
                <CircleCheck size={20} className="shrink-0 mt-0.5 text-success" />
              ) : (
                <CircleAlert size={20} className="shrink-0 mt-0.5 text-destructive" />
              )}
              <p
                id="reset-message"
                role="alert"
                className={`text-sm font-medium leading-relaxed ${
                  isSuccessMessage(message) ? 'text-success' : 'text-destructive'
                }`}
              >
                {message}
              </p>
            </div>
          )
        )}

        <HeroCtaButton type="submit" disabled={isPending} className="w-full">
          {isPending ? (
            <>
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              <span>جاري الإرسال...</span>
            </>
          ) : (
            'إرسال رابط إعادة التَّعيين'
          )}
        </HeroCtaButton>
      </form>

      <div className="flex justify-center mt-6 pt-2 border-t border-border/40">
        <Link
          href={authLink('/auth/login', redirectTo)}
          className="group inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-safe duration-200 ease-out py-1.5 px-3 rounded-lg hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 active:scale-[0.98]"
        >
          <ArrowLeft
            size={16}
            className="shrink-0 transition-transform duration-200 group-hover:-translate-x-1 rtl:rotate-180 rtl:group-hover:translate-x-1"
          />
          <span>العودة إلى تسجيل الدُّخول</span>
        </Link>
      </div>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}
