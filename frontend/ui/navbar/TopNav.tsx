'use client';

import { useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import NextImage from 'next/image';

import { NavDropdown, type NavLink } from './NavDropdown';
import { tolerateChunkFailure } from '../shared/lazy-chunk';

// Splitted off the initial chunk — same pattern as Navbar/FloatingActions: the
// unread count comes from the notifications context (a Supabase-backed fetch),
// so the bell loads on demand and the critical path stays lean.
const NotificationBell = dynamic(
  tolerateChunkFailure('notification bell', () =>
    import('../shared/notification-bell').then((m) => ({ default: m.NotificationBell }))
  ),
  { ssr: false, loading: () => null }
);

interface TopNavProps {
  /** The `التَّطبيقات` menu, centred in the bar. */
  servicesLink: NavLink;
  isServicesActive: boolean;
  logo?: string;
  isHomePage: boolean;
}

/**
 * The shell's single top bar, rendered at every width: the logo image at the
 * inline-start, `التَّطبيقات` centred, and the notification bell at the inline-end.
 * Account is not an avatar menu up here — the floating `BottomTabBar` owns that
 * entry point — so phone, tablet and desktop see the same three controls.
 */
export function TopNav({
  servicesLink,
  isServicesActive,
  logo: logoProp,
  isHomePage,
}: TopNavProps) {
  const scrollToHomeNode = () => {
    if (isHomePage) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // The logo and the tab bar's Home slot point at the same route, so a viewport
  // prefetch here was a second request for the page the bar already warms
  // (#2174). The brand link waits for intent; on a drill-down, where the bar is
  // not drawn, that is the only link to `/` and the tap still finds it warm.
  const [logoIntent, setLogoIntent] = useState(false);
  const markLogoIntent = () => setLogoIntent(true);

  return (
    <>
      {/* Brand Identity / Logo */}
      <div className="relative flex items-center shrink-0 select-none">
        <Link
          href="/"
          prefetch={logoIntent}
          onPointerEnter={markLogoIntent}
          onPointerDown={markLogoIntent}
          onFocus={markLogoIntent}
          className="group relative flex items-center rounded-2xl py-1 px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/80 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950 transition-safe duration-300 shrink-0 select-none"
          aria-label="رؤيَة رقَميَّة - الصفحة الرئيسية"
          onClick={scrollToHomeNode}
        >
          <div className="relative flex items-center justify-center">
            <NextImage
              src={logoProp ?? ''}
              alt="شعار رؤيَة رقَميَّة"
              width={48}
              height={48}
              priority
              data-visual="chrome-mark"
              className="h-8 w-8 rounded-full transition-safe duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105"
            />
          </div>
        </Link>
      </div>

      {/* التَّطبيقات — centred in the bar and identical from phone to desktop.
          The trigger opens the add/remove sheet (ADR-0146). */}
      {(servicesLink.subItems ?? []).length > 0 && (
        <NavDropdown
          link={servicesLink}
          isActive={isServicesActive}
          visual="chrome-services"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        />
      )}

      {/* Primary Actions & Controls Container */}
      <div className="flex items-center shrink-0">
        <NotificationBell />
      </div>
    </>
  );
}
