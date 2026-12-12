'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { House, MessagesSquare, Users, UserRound, type LucideIcon } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { markTabReturn } from '@/frontend/shared/view-return-local';
import { useSession } from '@/frontend/state/session-provider';
import { useChatUnreadConversations } from '@/frontend/state/chats/use-chat-unread-count';
import { BOTTOM_TAB_BAR_COPY } from './bottom-tab-bar-copy';
import { isAppRoot, isPrimaryRoute, TAB_ROUTES, type TabRoute } from './route-kind';

interface BottomTabSlot {
  label: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
  /** The visual gate's name for this slot, so the frame is measured by tab. */
  visual: string;
}

interface BottomTab extends BottomTabSlot {
  href: TabRoute;
}

/**
 * One entry per `TAB_ROUTES` member, keyed by the destination itself: the
 * `Record<TabRoute, …>` refuses a slot the list does not hold and a list entry
 * with no slot, so the bar and the view return cannot drift (#2401).
 */
const SLOTS: Record<TabRoute, BottomTabSlot> = {
  '/': {
    label: BOTTOM_TAB_BAR_COPY.homeLabel,
    icon: House,
    // Home stands for the door and its apps (ADR-0146): inside `/quran` the
    // member is still on a tab the homepage opened, so Home stays lit.
    isActive: (pathname) => isAppRoot(pathname),
    visual: 'chrome-tab-home',
  },
  '/chats': {
    // The conversation list is a destination of its own since ADR-0244: it left
    // the notification centre's tabs, so the bell no longer stands for both.
    // A thread is a drill-down (`/chats/[id]`), which is why this matches the
    // list exactly and not its children.
    label: BOTTOM_TAB_BAR_COPY.chatsLabel,
    icon: MessagesSquare,
    isActive: (pathname) => pathname === '/chats',
    visual: 'chrome-tab-chats',
  },
  '/community': {
    // The tab opens the public hub (issue #2045). The member's own feed is a
    // mode of that hub at an explicit URL, so the same tab stays lit on both —
    // it is not a second destination of this slot.
    label: BOTTOM_TAB_BAR_COPY.communityLabel,
    icon: Users,
    isActive: (pathname) => pathname === '/community' || pathname.startsWith('/community/'),
    visual: 'chrome-tab-community',
  },
  '/account': {
    label: BOTTOM_TAB_BAR_COPY.accountLabel,
    icon: UserRound,
    isActive: (pathname) => pathname.startsWith('/account'),
    visual: 'chrome-tab-account',
  },
};

/**
 * App-style bottom tab bar for the homepage, the account, chats and community
 * doors, and the app roots, shown at every width (ADR-0146, ADR-0149,
 * ADR-0244). It pairs with the fixed top navbar: phone and tablet get it flush to
 * the viewport edge, `lg` and up get the same bar floating clear of the page as a
 * fully rounded pill.
 *
 * Secondary pages render nothing: a real app drops its tab bar the moment you
 * step into a detail screen, and the `SecondaryHeader` floating back control
 * replaces it.
 */
export function BottomTabBar() {
  const pathname = usePathname();

  if (!isPrimaryRoute(pathname)) return null;
  return <PrimaryTabBar />;
}

/**
 * The read half of the intent prefetch (#2400). The bar keeps only the import:
 * the policy and the read modules live behind it, because the bar is root
 * chrome and no destination's read may ride every primary route's first
 * JavaScript (ADR-0268's budget rule).
 */
const destinationWarms = () => import('@/frontend/state/navigation/warm-destination');

/**
 * The view return's note (#2401, ADR-0270): the slot that is arriving restores
 * its own offset, while every other arrival — a cold load, a reload, a link, a
 * push — starts at the top.
 *
 * A press on the slot already lit is not a return anywhere, and a modified click
 * opens another tab or window rather than navigating this document; neither
 * leaves a note, so neither can restore a position nothing moved away from.
 *
 * This is one of the two shapes a return takes: when the pressed slot names the
 * entry behind, `NavHistoryTracker` turns the click into `router.back()` and this
 * handler never runs — that arrival is noted by `ViewReturn` on the traversal.
 */
function noteTabReturn(
  event: MouseEvent<HTMLAnchorElement>,
  tab: BottomTab,
  isActive: boolean
): void {
  if (isActive) return;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;

  markTabReturn(tab.href);
}

/**
 * The bar itself, mounted only on a primary route. Split from the gate above so
 * the badge's aggregate read is issued only where the bar is actually drawn: a
 * thread or a drill-down must not pay for a count it does not show.
 */
function PrimaryTabBar() {
  const pathname = usePathname();
  const { user } = useSession();
  // The Chats slot's count only, read as one aggregate rather than the list
  // (#1803).
  const unreadConversations = useChatUnreadConversations(Boolean(user), user?.id ?? null);
  /**
   * One prefetch policy for the four slots (#2174, #2260).
   *
   * A slot asks for its destination on intent — pointer enter, pointer down or
   * focus — never in the viewport. A viewport prefetch loaded a destination's
   * client graph on every primary screen, including the pages the member never
   * opened: the audit measured 23.9 KB of client chunks on `/athkar` for the
   * `/account` and `/notifications` links alone, and Chats alone was ~38 KB
   * (#2260). The tap still finds the route in the router cache, because the
   * gesture that was going to open it starts the fetch.
   */
  const [intent, setIntent] = useState<Record<string, boolean>>({});
  const markIntent = (href: string) =>
    setIntent((current) => (current[href] ? current : { ...current, [href]: true }));

  /** No gesture, no warm module, no chunk: a screen nobody reached for pays none of it. */
  const warmed = useRef(false);

  /**
   * The data half of the intent prefetch (#2400): the route prefetch fills the
   * router cache with a data-free shell, the warm starts the read itself on the
   * same gesture.
   */
  const warm = (tab: BottomTab) => {
    if (tab.isActive(pathname ?? '')) return;
    warmed.current = true;
    void destinationWarms().then(({ warmDestination }) =>
      warmDestination(tab.href, user?.id ?? null)
    );
  };

  // A warm belongs to the gesture that asked for it: reaching another
  // destination aborts it, and leaving the primary chrome aborts the rest.
  // Neither effect loads the warm module until a gesture has.
  useEffect(() => {
    if (!warmed.current) return;
    void destinationWarms().then(({ cancelDestinationWarms }) =>
      cancelDestinationWarms(pathname ?? '')
    );
  }, [pathname]);

  useEffect(
    () => () => {
      if (!warmed.current) return;
      void destinationWarms().then(({ cancelDestinationWarms }) => cancelDestinationWarms());
    },
    []
  );

  const prefetchFor = (tab: BottomTab) => {
    const ask = () => {
      markIntent(tab.href);
      warm(tab);
    };

    return {
      prefetch: intent[tab.href] ?? false,
      onPointerEnter: ask,
      onPointerDown: ask,
      onFocus: ask,
    };
  };

  return (
    <nav
      data-bottom-tabbar
      data-visual="chrome-tabbar"
      aria-label={BOTTOM_TAB_BAR_COPY.navLabel}
      className="safe-area-inset-bottom fixed inset-x-0 bottom-0 z-40 max-lg:border-t max-lg:bg-background border-border print:hidden lg:mx-auto lg:w-[32rem] lg:max-w-[calc(100vw-3rem)] lg:rounded-full lg:border lg:bg-card"
    >
      {/* `border-t` and `max-w-md` are written as `max-lg:` variants on purpose: a
          bare base utility here loses to a surface's copy of it (ADR-0132), so a
          surface that emits the same base class would strip `lg:border` and
          `lg:max-w-none` off the desktop bar. */}
      <ul className="mx-auto flex max-lg:max-w-md items-stretch lg:max-w-none">
        {TAB_ROUTES.map((href) => {
          const tab: BottomTab = { href, ...SLOTS[href] };
          const isActive = tab.isActive(pathname ?? '');
          const Icon = tab.icon;
          const badge = tab.href === '/chats' ? unreadConversations : 0;
          const intentLink = prefetchFor(tab);

          return (
            <li key={tab.href} className="flex-1">
              <Link
                href={tab.href}
                {...intentLink}
                onClick={(event) => noteTabReturn(event, tab, isActive)}
                data-visual={tab.visual}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'group relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 pt-2 pb-1.5 text-[11px] font-bold leading-none transition-safe duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                  isActive
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground active:scale-95'
                )}
              >
                <span className="relative">
                  <Icon
                    className={cn(
                      'h-5 w-5 transition-transform duration-200',
                      isActive ? 'scale-105' : 'group-hover:scale-105'
                    )}
                    aria-hidden="true"
                  />
                  {badge > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -end-2 flex min-w-4.5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white shadow-xs shadow-rose-500/40 ring-2 ring-background"
                    >
                      {badge > 99 ? '99+' : badge}
                    </span>
                  )}
                </span>
                <span>{tab.label}</span>
                {badge > 0 && <span className="sr-only">{badge}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
