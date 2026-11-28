'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Keyboard, X } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { keyboardBridgeAvailable, keyboardEnabled } from '@/frontend/shared/keyboard';
import { buttonVariants } from '@/frontend/ui/primitives/button';

const DISMISS_KEY = 'royaraqamia.keyboard-discovery.dismissed';

/**
 * The keyboard's one door on the door (ADR-0219).
 *
 * The IME ships inside the APK but off, and Android alone can turn it on, so a
 * release note is not discovery: a member who never opens the account page never
 * meets it. This card is shown once, only to the shell that can run the IME, and
 * only until Android reports the keyboard enabled. It is not a control — the
 * switch is the account page's — so it never claims to enable anything here.
 *
 * A browser has no bridge, so the card is absent there by the same check the
 * account row uses. `localStorage` is the dismissal; a WebView that refuses it
 * still sees the card, and the dismissal simply does not survive the session.
 */
export function KeyboardDiscoveryCard() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const refresh = () => {
      if (!keyboardBridgeAvailable() || keyboardEnabled()) {
        setVisible(false);
        return;
      }
      try {
        if (window.localStorage.getItem(DISMISS_KEY) === '1') {
          setVisible(false);
          return;
        }
      } catch {
        // Private mode: show it anyway rather than hide the only door.
      }
      setVisible(true);
    };

    refresh();
    // Android's settings are another activity: the answer is only readable when
    // the document comes back into focus, exactly like the account row.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  if (!visible) return null;

  function dismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  }

  return (
    <div
      role="status"
      className="relative mx-auto mb-5 w-full max-w-7xl overflow-hidden rounded-2xl border border-primary/30 bg-linear-to-br from-primary/12 via-primary/6 to-accent-indigo/10 p-4 shadow-lg shadow-primary/5 sm:p-5"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/25"
          >
            <Keyboard className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold leading-snug text-foreground sm:text-base">
              لوحة مفاتيح عربية من رؤيَة رقَميَّة
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
              تأتي مع التطبيق ومطفأة. فعّلها من صفحة الحساب، ثم اخترها من إعدادات لوحة المفاتيح في
              الجهاز.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
          <Link
            href="/account"
            onClick={dismiss}
            className={cn(buttonVariants({ variant: 'hero', size: 'sm' }), 'w-full sm:w-auto')}
          >
            الذهاب إلى الحساب
          </Link>
          <button
            type="button"
            onClick={dismiss}
            aria-label="إخفاء بطاقة لوحة المفاتيح"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
