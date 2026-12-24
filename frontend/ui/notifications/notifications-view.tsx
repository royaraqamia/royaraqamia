'use client';

import Link from 'next/link';
import {
  BadgeCheck,
  Bell,
  CalendarCheck2,
  CalendarClock,
  Check,
  CircleCheck,
  CircleDollarSign,
  FileText,
  GraduationCap,
  Link2,
  Megaphone,
  MessagesSquare,
  UserPlus,
  X,
} from 'lucide-react';

import type { NotificationWithMeta } from '@/shared/contracts/notifications';
import { formatHijriDate, timeAgoParts } from '@/frontend/shared/format';
import { cn } from '@/frontend/shared/cn';
import { useNotificationsPage } from '@/frontend/state/notifications/use-notifications-page';
import { useSession } from '@/frontend/state/session-provider';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { LoadingList } from '@/frontend/ui/shared/loading-skeletons';
import { SectionTitle, SectionTitleHighlight } from '@/frontend/ui/shared/section-title';
import { SignInCta } from '@/frontend/ui/shared/sign-in-cta';
import { notificationTarget } from './notification-target';
import { NOTIFICATIONS_COPY } from './notifications-copy';
import { notificationsScreenScope } from './notifications-screen-scope';

/**
 * What a past instant is, in the notifications surface's own words (#1391).
 *
 * The thresholds are the shared formatter's (`timeAgoParts`, ADR-0104); the
 * sentences are this surface's generated copy, which the app draws from the same
 * file, so a row and its port cannot disagree about "two hours ago".
 */
export function notificationsTimeAgo(dateStr: string): string {
  const parts = timeAgoParts(dateStr);
  switch (parts.unit) {
    case 'now':
      return NOTIFICATIONS_COPY.agoNow;
    case 'minutes':
      return NOTIFICATIONS_COPY.agoMinutes.replace('{count}', String(parts.count));
    case 'hours':
      return NOTIFICATIONS_COPY.agoHours.replace('{count}', String(parts.count));
    case 'days':
      return NOTIFICATIONS_COPY.agoDays.replace('{count}', String(parts.count));
    case 'weeks':
      return NOTIFICATIONS_COPY.agoWeeks.replace('{count}', String(parts.count));
    case 'date':
      return formatHijriDate(dateStr);
  }
}

const typeIcons: Record<string, React.ReactNode> = {
  certificate_issued: <BadgeCheck size={18} />,
  habit_reminder: <CircleCheck size={18} />,
  recovery_nudge: <CalendarClock size={18} />,
  expense_alert: <CircleDollarSign size={18} />,
  link_clicked: <Link2 size={18} />,
  system_announcement: <Megaphone size={18} />,
  training_application: <GraduationCap size={18} />,
  consultation_booking: <CalendarCheck2 size={18} />,
  chat_request: <MessagesSquare size={18} />,
  new_follower: <UserPlus size={18} />,
  post_published: <FileText size={18} />,
  post_comment: <MessagesSquare size={18} />,
};

/**
 * The bell's destination: every notification type the product writes, in one
 * feed (#1391). Conversations are not a tab of it any more — they are the Chats
 * destination beside Home (ADR-0244) — so this page has one list and no tab
 * state, and the URL that used to name a tab is a redirect.
 */
export function NotificationsView() {
  const { user } = useSession();
  const { list, unreadCount, markAsRead, markAllAsRead, deleteNotification, refresh } =
    useNotificationsPage();
  useScreenScope(notificationsScreenScope());

  // Guests see the page too — the bell is chrome, not a member-only control — and
  // signing in returns them here.
  const loginHref = `/auth/login?redirect=${encodeURIComponent('/notifications')}`;

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 sm:px-6">
      <header className="mb-8 text-center">
        <SectionTitle as="h1">
          <SectionTitleHighlight>الإشعارات</SectionTitleHighlight>
        </SectionTitle>
      </header>
      {user ? (
        <div className="mb-3 flex min-h-7 items-center justify-end">
          {unreadCount > 0 && (
            <button
              type="button"
              data-visual="notifications-mark-all"
              onClick={() => markAllAsRead()}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-primary transition-safe duration-150 hover:bg-primary/10 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:scale-95"
            >
              <Check size={14} className="shrink-0" />
              <span>{NOTIFICATIONS_COPY.markAllRead}</span>
            </button>
          )}
        </div>
      ) : null}

      <section data-visual="notifications-panel" className="mt-4">
        {/* One order owns the panel (#2139): the session's wait, a resolved
            guest, the read's failure, its empty answer, then rows. A signed-in
            member is never told the alerts are gone before the read answers. */}
        {list.screen === 'loading' ? (
          <LoadingList
            data-visual="notifications-loading"
            label={NOTIFICATIONS_COPY.loading}
            rows={4}
          />
        ) : list.screen === 'guest' ? (
          <PanelState icon={<Bell size={24} />} testId="notifications-guest">
            <p className="text-sm font-bold text-foreground">{NOTIFICATIONS_COPY.signInTitle}</p>
            <SignInCta href={loginHref} className="mt-4" />
          </PanelState>
        ) : list.screen === 'failed' ? (
          <PanelState icon={<Bell size={24} />} testId="notifications-failed">
            <p className="text-sm font-bold text-foreground">{NOTIFICATIONS_COPY.listError}</p>
            <button
              type="button"
              onClick={() => void refresh()}
              className="mt-4 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium text-foreground transition-safe duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {NOTIFICATIONS_COPY.retry}
            </button>
          </PanelState>
        ) : list.screen === 'empty' ? (
          <PanelState icon={<Bell size={24} />} testId="notifications-empty">
            <p className="text-sm font-bold text-foreground">{NOTIFICATIONS_COPY.emptyTitle}</p>
            <p className="mt-1 text-xs text-muted-foreground/70">{NOTIFICATIONS_COPY.emptyBody}</p>
          </PanelState>
        ) : (
          <ul
            data-visual="notifications-list"
            className="divide-y divide-border/40 overflow-hidden rounded-2xl border border-border/70 bg-card/60 shadow-xs"
          >
            {list.rows.map((notification) => (
              <NotificationRow
                key={notification.id}
                notification={notification}
                onMarkRead={markAsRead}
                onDelete={deleteNotification}
              />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

interface PanelStateProps {
  children: React.ReactNode;
  icon?: React.ReactNode;
  /** The visual gate's name for this state's frame. */
  testId?: string;
}

/** The page's one empty/loading frame, so every state has the same rhythm. */
function PanelState({ children, icon, testId }: PanelStateProps) {
  return (
    <div
      data-visual={testId}
      className="flex flex-col items-center justify-center rounded-2xl border border-border/70 bg-card/60 px-4 py-14 text-center shadow-xs"
    >
      {icon && (
        <div className="mb-3 rounded-full border border-border/40 bg-muted/60 p-3.5 text-muted-foreground/80 shadow-inner">
          {icon}
        </div>
      )}
      {children}
    </div>
  );
}

interface NotificationRowProps {
  notification: NotificationWithMeta;
  onMarkRead: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function NotificationRow({ notification, onMarkRead, onDelete }: NotificationRowProps) {
  const target = notificationTarget(notification);
  const read = notification.is_read;

  const open = () => {
    if (!read) void onMarkRead(notification.id);
  };

  const body = (
    <div className="flex items-start gap-3.5 pe-8">
      <div
        data-visual="notification-icon"
        className={cn(
          'flex shrink-0 items-center justify-center rounded-xl p-2.5 transition-colors duration-200',
          read
            ? 'bg-muted/80 text-muted-foreground group-hover:bg-muted group-hover:text-foreground'
            : 'bg-primary/10 text-primary ring-1 ring-primary/20'
        )}
      >
        {typeIcons[notification.type] ?? <Bell size={18} />}
      </div>

      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex items-center justify-between gap-2">
          <p
            data-visual="notification-title"
            className={cn(
              'text-sm leading-snug tracking-tight',
              read ? 'font-medium text-foreground/80' : 'font-bold text-foreground'
            )}
          >
            {notification.title}
          </p>
          {!read && (
            <span
              data-visual="notification-unread"
              className="h-2 w-2 shrink-0 rounded-full bg-primary ring-4 ring-primary/20"
              role="status"
            >
              <span className="sr-only">{NOTIFICATIONS_COPY.unreadLabel}</span>
            </span>
          )}
        </div>

        {notification.body && (
          <p
            data-visual="notification-body"
            className="mt-1 line-clamp-2 text-xs font-normal leading-relaxed text-muted-foreground/80"
          >
            {notification.body}
          </p>
        )}

        {/*
          Only the colour moves: this line's 11px is recorded in the gated app
          pair, so a size step needs a native re-record rather than a web edit.
        */}
        <p
          data-visual="notification-time"
          className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-metadata"
        >
          {notificationsTimeAgo(notification.created_at)}
        </p>
        {/* The row's press leads to the post; name that press in both clients. */}
        {(notification.type === 'post_published' || notification.type === 'post_comment') && (
          <span className="sr-only">{NOTIFICATIONS_COPY.postPublishedOpen}</span>
        )}
      </div>
    </div>
  );

  return (
    <li
      data-visual="notification-row"
      className={cn(
        'group relative transition-safe duration-200 ease-out',
        'focus-within:bg-accent/60',
        read
          ? 'hover:bg-muted/50'
          : 'bg-primary/4 hover:bg-primary/8 dark:bg-primary/8 dark:hover:bg-primary/[0.14]'
      )}
    >
      {target ? (
        <Link
          href={target}
          onClick={open}
          className="block px-4 py-3.5 focus-visible:bg-accent/80 focus-visible:outline-none"
        >
          {body}
        </Link>
      ) : (
        <button
          type="button"
          onClick={open}
          className="block w-full px-4 py-3.5 text-start focus-visible:bg-accent/80 focus-visible:outline-none"
        >
          {body}
        </button>
      )}

      {/* A sibling of the row's link, never a child: a button inside an anchor is
          invalid, and the delete has to stay reachable without opening the row. */}
      <button
        type="button"
        data-visual="notification-delete"
        onClick={() => void onDelete(notification.id)}
        aria-label={NOTIFICATIONS_COPY.deleteLabel}
        className={cn(
          'absolute top-3 end-3 rounded-lg p-1.5 text-muted-foreground/70 transition-safe duration-150',
          'hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-destructive',
          'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
        )}
      >
        <X size={14} />
      </button>
    </li>
  );
}
