'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { House, Users, UserRound, type LucideIcon } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { BOTTOM_TAB_BAR_COPY } from './bottom-tab-bar-copy';
import { isAppRoot, isPrimaryRoute } from './route-kind';

interface BottomTab {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
  /** The visual gate's name for this slot, so the frame is measured by tab. */
  visual: string;
}

const TABS: BottomTab[] = [
  {
    href: '/',
    label: BOTTOM_TAB_BAR_COPY.homeLabel,
    icon: House,
    // Home stands for the door and its apps (ADR-0146): inside `/quran` the
    // member is still on a tab the homepage opened, so Home stays lit.
    isActive: (pathname) => isAppRoot(pathname),
    visual: 'chrome-tab-home',
  },
  {
    // The tab opens the public hub (issue #2045). The member's own feed is a
    // mode of that hub at an explicit URL, so the same tab stays lit on both —
    // it is not a second destination of this slot.
    href: '/community',
    label: BOTTOM_TAB_BAR_COPY.communityLabel,
    icon: Users,
    isActive: (pathname) => pathname === '/community' || pathname.startsWith('/community/'),
    visual: 'chrome-tab-community',
  },
  {
    href: '/account',
    label: BOTTOM_TAB_BAR_COPY.accountLabel,
    icon: UserRound,
    isActive: (pathname) => pathname.startsWith('/account'),
    visual: 'chrome-tab-account',
  },
];

/**
 * App-style bottom tab bar for the homepage, the account and community doors,
 * and the eleven app roots, shown at every width (ADR-0146, ADR-0149). It pairs
 * with the fixed top navbar: phone and tablet get it flush to the viewport
 * edge, `lg` and up get the same bar floating clear of the page as a fully
 * rounded pill.
 *
 * Secondary pages render nothing: a real app drops its tab bar the moment you
 * step into a detail screen, and the `SecondaryHeader` floating back control
 * replaces it.
 */
export function BottomTabBar() {
  const pathname = usePathname();

  if (!isPrimaryRoute(pathname)) return null;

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
        {TABS.map((tab) => {
          const isActive = tab.isActive(pathname ?? '');
          const Icon = tab.icon;

          return (
            <li key={tab.href} className="flex-1">
              <Link
                href={tab.href}
                data-visual={tab.visual}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'group relative flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 pt-2 pb-1.5 text-[11px] font-bold leading-none transition-safe duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                  isActive
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground active:scale-95'
                )}
              >
                <Icon
                  className={cn(
                    'h-5 w-5 transition-transform duration-200',
                    isActive ? 'scale-105' : 'group-hover:scale-105'
                  )}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
