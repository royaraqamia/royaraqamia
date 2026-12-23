'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  CalendarDays,
  CircleQuestionMark,
  LogOut,
  MessageCircle,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { SUPPORT_USERNAME } from '@/frontend/shared/constants';
import { useAccountGate } from '@/frontend/state/use-account-list';
import { useSession } from '@/frontend/state/session-provider';
import { Switch } from '@/frontend/ui/primitives/switch';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import { PushNotificationToggle } from '@/frontend/ui/shared/push-notification-toggle';
import { SignInPromptDialog } from '@/frontend/ui/shared/sign-in-prompt-dialog';
import { AccountRow } from './account-row';
import { AppearanceToggle } from './appearance-toggle';
import { rowClasses } from './row-classes';
import { ACCOUNT_ROWS_COPY } from './account-rows-copy';

/*
 * The Telegram link row arrives in its own chunk: it is a member action with
 * its own request and dialog, and keeping it out of the account's first paint
 * holds the route inside its weight budget (#1662).
 */
const TelegramLinkRow = dynamic(
  () => import('./telegram-link-row').then((mod) => mod.TelegramLinkRow),
  { ssr: false }
);

interface AccountRowsProps {
  /** The signed-in member's sign-out, after the question below is answered. */
  onSignOut: () => void;
  /** Rows that belong between the account actions and the public links. */
  children?: ReactNode;
}

/**
 * The account's one calendar switch.
 *
 * A guest has no account to store a choice on and reads Hijri like the rest of
 * the site (ADR-0176: no per-visitor cookie on a document), so the row is drawn
 * only for a member. The choice itself lives on the account and reaches every
 * formatter through the session, not through this component.
 */
function DateCalendarToggle({ signedIn }: { signedIn: boolean }) {
  const { dateCalendar, chooseDateCalendar } = useSession();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  if (!signedIn) return null;

  const hijri = dateCalendar === 'hijri';

  async function change(next: boolean) {
    setSaving(true);
    setFailed(null);
    try {
      await chooseDateCalendar(next ? 'hijri' : 'gregorian');
    } catch (error) {
      setFailed(
        error instanceof Error && error.message
          ? error.message
          : ACCOUNT_ROWS_COPY.dateCalendarError
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={cn(rowClasses, 'flex-wrap gap-y-2')}>
      <span className="flex items-center gap-2.5">
        <CalendarDays aria-hidden="true" className="w-4 h-4 shrink-0 text-primary" />
        <span>{ACCOUNT_ROWS_COPY.dateCalendarTitle}</span>
      </span>
      <span className="mr-auto inline-flex items-center gap-2 text-sm">
        <span className={hijri ? 'font-bold text-foreground' : 'text-muted-foreground'}>
          {ACCOUNT_ROWS_COPY.dateCalendarHijri}
        </span>
        <Switch
          checked={hijri}
          label={
            hijri ? ACCOUNT_ROWS_COPY.dateCalendarSwitchOn : ACCOUNT_ROWS_COPY.dateCalendarSwitchOff
          }
          onChange={(next) => void change(next)}
          disabled={saving}
        />
        <span className={hijri ? 'text-muted-foreground' : 'font-bold text-foreground'}>
          {ACCOUNT_ROWS_COPY.dateCalendarGregorian}
        </span>
      </span>
      {failed && (
        <span className="w-full text-xs text-destructive" role="alert">
          {failed}
        </span>
      )}
    </div>
  );
}

/**
 * The account area's rows and its sign-out (#948).
 *
 * The page's action rows, the public links under them and the question before a
 * sign-out, extracted so the app can draw the same screen from the same words
 * (ADR-0098). A member gets a link and a sign-out button; a guest gets the gated
 * rows as buttons that open the sign-in prompt, and no sign-out.
 *
 * The news and links rows are not here any more (ADR-0153): each app opens its
 * own account screen from its own page's FAB, and the row duplicated that door.
 * The legal rows (privacy, terms, security) left the same way (ADR-0153's
 * amendment): the pages keep their own URLs, and the account page stopped
 * offering a door to them.
 *
 * The shell-only rows (`InstallSection`, `ShellChangelogRow`) arrive as children
 * so they keep the page's order: after the account actions and before the FAQ.
 */
export function AccountRows({ onSignOut, children }: AccountRowsProps) {
  const gate = useAccountGate();
  const { isAdmin } = useSession();
  const [isSignOutOpen, setIsSignOutOpen] = useState(false);
  /** The destination a guest picked; also what the sign-in prompt returns them to. */
  const [promptHref, setPromptHref] = useState<string | null>(null);

  return (
    <>
      <nav aria-label={ACCOUNT_ROWS_COPY.navLabel} className="flex flex-col gap-2.5">
        {/* The device's notification switch is a setting, not a destination, so it
            sits above the rows that navigate: it applies to the whole account and
            decides whether the device alerts at all (#1023). It owns its own guest
            state — a guest has no account for the server to attach a device to, so
            the component draws this page's gated row instead of a switch whose
            only reachable answer is "انتهت جلستك". */}
        <PushNotificationToggle onRequireAuth={() => setPromptHref('/account')} />

        <AppearanceToggle />
        <DateCalendarToggle signedIn={gate === 'member'} />
        <TelegramLinkRow signedIn={gate === 'member'} />

        <AccountRow
          href="/account/blocked"
          icon={ShieldOff}
          label={ACCOUNT_ROWS_COPY.blocked}
          onRequireAuth={setPromptHref}
        />

        {/* Public: a visitor may read the plans without an account, so this is a
            plain link rather than a row that opens the sign-in prompt. */}
        <PlainRow href="/pricing" icon={Sparkles} label={ACCOUNT_ROWS_COPY.pricing} />

        {isAdmin && <PlainRow href="/admin" icon={ShieldCheck} label={ACCOUNT_ROWS_COPY.admin} />}

        {children}

        {/* Public, so it is a plain link for guests and members alike — unlike
            the rows above, it has nothing to gate. */}
        <PlainRow href="/account/faq" icon={CircleQuestionMark} label={ACCOUNT_ROWS_COPY.faq} />

        {/* Support is a chat with the site's own account, in the product rather
            than on WhatsApp. Gated like the rows above: a guest gets the prompt
            here and the sign-in page returns them to the chat they picked. */}
        <AccountRow
          href={`/chats/new?to=${encodeURIComponent(SUPPORT_USERNAME)}`}
          icon={MessageCircle}
          label={ACCOUNT_ROWS_COPY.contact}
          onRequireAuth={setPromptHref}
        />

        {gate === 'member' && (
          <button
            type="button"
            onClick={() => setIsSignOutOpen(true)}
            className={cn(
              rowClasses,
              'text-destructive/90 hover:text-destructive hover:bg-destructive/10 hover:border-destructive/30'
            )}
          >
            <span className="flex items-center gap-2.5">
              <LogOut aria-hidden="true" className="w-4 h-4 shrink-0 text-destructive" />
              <span>{ACCOUNT_ROWS_COPY.signOut}</span>
            </span>
          </button>
        )}
      </nav>

      <ConfirmDialog
        open={isSignOutOpen}
        title={ACCOUNT_ROWS_COPY.signOut}
        message={ACCOUNT_ROWS_COPY.signOutMessage}
        confirmLabel={ACCOUNT_ROWS_COPY.signOut}
        cancelLabel={ACCOUNT_ROWS_COPY.cancel}
        onConfirm={() => {
          setIsSignOutOpen(false);
          onSignOut();
        }}
        onCancel={() => setIsSignOutOpen(false)}
        variant="danger"
      />

      {/* The guest gate for the rows above — the same nudge every other control
          on a public page gives, aimed at the page they picked. */}
      <SignInPromptDialog
        open={promptHref !== null}
        onDismiss={() => setPromptHref(null)}
        redirectTo={promptHref ?? '/account'}
        title={ACCOUNT_ROWS_COPY.signInPrompt}
        signInLabel={ACCOUNT_ROWS_COPY.signIn}
        cancelLabel={ACCOUNT_ROWS_COPY.cancel}
      />
    </>
  );
}

/** A row with no session gate: the page opens it for a guest too. */
function PlainRow({ href, icon: Icon, label }: { href: string; icon: LucideIcon; label: string }) {
  return (
    <Link href={href} className={rowClasses}>
      <span className="flex items-center gap-2.5">
        <Icon aria-hidden="true" className="w-4 h-4 shrink-0 text-primary" />
        <span>{label}</span>
      </span>
      <span className="text-primary/70 opacity-0 -translate-x-1 transition-safe duration-150 ease-out group-hover:opacity-100 group-hover:translate-x-0">
        ←
      </span>
    </Link>
  );
}
