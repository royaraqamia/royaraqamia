'use client';

import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import {
  Check,
  CircleAlert,
  Download,
  Loader2,
  MonitorSmartphone,
  RefreshCw,
  Share2,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import { installChannelFor, type InstallChannel } from '@/frontend/shared/install-target';
import {
  openInstrument,
  registerInstrumentTap,
  isInstrumentGestureTarget,
} from '@/frontend/shared/instrument-gesture';
import { isNativeApp } from '@/frontend/shared/native-shell';
import {
  checkShellUpdate,
  fetchShellManifest,
  formatShellSize,
  getShellUpdateState,
  requestAppUpdateOffer,
  SHELL_UPDATE_IDLE,
  shellCheckedAgo,
  shellVersionFromUserAgent,
  subscribeShellUpdate,
  type ShellManifest,
  type ShellUpdateSnapshot,
} from '@/frontend/shared/shell-update';
import { usePWAContext } from '@/frontend/ui/PWAProvider';

import { rowClasses } from './row-classes';

/**
 * How this document got here. `app` means the Android shell (the site inside the
 * Capacitor WebView), which installs nothing — it asks whether it is behind
 * instead. Resolved after mount: the answer lives in the user agent, which the
 * server does not have.
 */
type ShellMode = 'pending' | 'app' | 'web';

const INSTALL_LABEL = 'تثبيت التَّطبيق';

/** The server has not read anything, and a document is the only place that can. */
function getServerSnapshot(): ShellUpdateSnapshot {
  return SHELL_UPDATE_IDLE;
}

/**
 * The one install this device can actually perform (#1500), drawn as a single
 * row — never an expander over a list of one.
 *
 * The plan comes from `installChannelFor`: Android downloads the APK, a Chromium
 * desktop calls the browser's own prompt, and Safari (iOS, macOS 17+) gets the
 * steps in its own menus, because it installs without exposing a prompt. The
 * browsers with no install path at all (Firefox, and Chrome/Edge on iOS) get no
 * row: an instruction there would be false.
 *
 * Inside the shell neither applies — there is nothing to install — so the same
 * row becomes a view of the update channel (ADR-0280): the state lives inside
 * the row's second line instead of a sentence floating under it, the check runs
 * when the page opens and when it returns to the foreground, and a tap asks the
 * shell for its dismissable offer. An automatic check is read-only: it must never
 * ask for the card, or an offer the user put off would return by itself.
 *
 * A newer APK the rollout has not reached this device yet is not «current». The
 * page cannot know the device's cohort and the shell has not offered it, so the
 * honest sentence is that nothing is available now; the native prompt remains
 * the only thing that says otherwise.
 *
 * The shell is recognised from its user agent first. `isNativeApp()` reads the
 * bridge, which the page does not always receive on an older WebView
 * (ionic-team/capacitor#7454), and reading "web" there would offer a visitor
 * inside the app an install they cannot use.
 */
export function InstallSection() {
  const { canInstall, isInstalled, promptInstall } = usePWAContext();
  const [mode, setMode] = useState<ShellMode>('pending');
  const [channel, setChannel] = useState<InstallChannel>('none');
  const [manifest, setManifest] = useState<ShellManifest | null>(null);
  // The channel is a module store; this row is one view of it. Inlining the
  // subscription keeps the account chunk from growing a second module just to
  // hold two callbacks (ADR-0280).
  const state = useSyncExternalStore(subscribeShellUpdate, getShellUpdateState, getServerSnapshot);
  const check = useCallback(() => checkShellUpdate({ force: true }), []);
  const revalidate = useCallback(() => checkShellUpdate(), []);
  const [offerRefused, setOfferRefused] = useState(false);
  const [, setCheckedTick] = useState(0);
  const statusId = useId();

  useEffect(() => {
    const installed = shellVersionFromUserAgent(navigator.userAgent);
    setMode(installed !== null || isNativeApp() ? 'app' : 'web');
    setChannel(installChannelFor(navigator.userAgent, navigator.maxTouchPoints ?? 0));
  }, []);

  // The APK's URL is read from beside the site, so the row always points at the
  // newest release rather than at a shape someone has to keep in step.
  const downloadsApk = mode === 'web' && channel === 'android-apk' && !isInstalled;
  useEffect(() => {
    if (!downloadsApk) return;

    let cancelled = false;
    void fetchShellManifest().then((next) => {
      if (!cancelled) setManifest(next);
    });

    return () => {
      cancelled = true;
    };
  }, [downloadsApk]);

  // The row answers before it is tapped, from the manifest the shell already
  // read on launch. A returning document asks again, but only after the channel's
  // own freshness window, so bringing the app back does not become a poll.
  useEffect(() => {
    if (mode !== 'app') return;

    void revalidate();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void revalidate();
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    // A connection that comes back is the one event the freshness window must
    // not swallow: an offline check clears it, so this asks at once.
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [mode, revalidate]);

  // «آخر تحقّق قبل 3 دقائق» would otherwise sit frozen on a page left open.
  useEffect(() => {
    if (state.status !== 'current') return;
    const id = window.setInterval(() => setCheckedTick((tick) => tick + 1), 60_000);
    return () => window.clearInterval(id);
  }, [state.status]);

  const runCheck = async () => {
    setOfferRefused(false);

    // An update is already known; the tap is the answer to it, not another read.
    if (state.status === 'available') {
      setOfferRefused(!requestAppUpdateOffer());
      return;
    }

    await check();
  };

  if (mode === 'pending') return null;

  if (mode === 'app') {
    const { status, installedName, latest, failure, checkedAt } = state;
    const checking = status === 'checking';
    const size = latest && latest.sizeBytes > 0 ? formatShellSize(latest.sizeBytes) : null;
    const range =
      status === 'available' &&
      installedName &&
      latest?.versionName &&
      latest.versionName !== installedName
        ? `الإصدار ${installedName} ← ${latest.versionName}${size ? ` · ${size}` : ''}`
        : null;

    const versionLine = range ?? (installedName ? `الإصدار ${installedName}` : null);
    const statusLine =
      status === 'checking'
        ? 'جاري التَّحقُّق…'
        : status === 'current'
          ? 'أنت على أحدث إصدار'
          : status === 'waiting'
            ? 'لا تحديث متاح الآن'
            : status === 'failed'
              ? failure === 'offline'
                ? 'تعذّر التَّحقُّق — لا يوجد اتصال بالإنترنت'
                : 'تعذّر التَّحقُّق من التَّحديث'
              : '';

    const detail =
      status === 'available'
        ? offerRefused
          ? 'سيُعرَض عليك التَّحديث عند إعادة فتح التَّطبيق'
          : latest?.notes
        : status === 'current' && checkedAt !== null
          ? `آخر تحقّق ${shellCheckedAgo(checkedAt, Date.now())}`
          : null;

    const actionLabel =
      status === 'available'
        ? 'تحديث'
        : status === 'failed'
          ? 'إعادة المحاولة'
          : status === 'waiting'
            ? 'تحقّق'
            : null;

    const Icon = checking
      ? Loader2
      : status === 'current'
        ? Check
        : status === 'failed'
          ? CircleAlert
          : status === 'available'
            ? Download
            : RefreshCw;

    // The minute tick must not announce itself: the time is left out of the
    // live region, and the state sentence is what a screen reader hears.
    const announcement = [versionLine, statusLine, status === 'available' ? detail : null]
      .filter((part): part is string => Boolean(part))
      .join(' · ');

    return (
      <div className="flex flex-col">
        <button
          type="button"
          onClick={(event) => {
            // Seven taps on the version line open the diagnostics instrument
            // (#2530). It has no label and no row of its own: the release APK
            // carries the instrument so the phone can be measured, and this is
            // the only way in. Anywhere else the row does what it says.
            if (isInstrumentGestureTarget(event.target)) {
              if (registerInstrumentTap()) openInstrument();
              return;
            }
            void runCheck();
          }}
          disabled={checking}
          aria-busy={checking}
          className={cn(rowClasses, checking && 'opacity-70')}
        >
          <span className="flex min-w-0 items-start gap-2.5">
            <Icon
              aria-hidden="true"
              className={cn('mt-0.5 w-4 h-4 shrink-0 text-primary', checking && 'animate-spin')}
            />
            <span className="min-w-0">
              <span className="block truncate">التَّحقُّق من وجود تحديث</span>
              {(versionLine || statusLine) && (
                <span
                  data-instrument-secret=""
                  className="mt-0.5 block text-[11px] font-normal leading-relaxed text-muted-foreground"
                >
                  {versionLine}
                  {versionLine && statusLine ? ' · ' : ''}
                  {statusLine}
                </span>
              )}
              {detail && (
                <span className="mt-0.5 block text-[11px] font-normal leading-relaxed text-muted-foreground/80">
                  {detail}
                </span>
              )}
            </span>
          </span>
          {actionLabel && (
            <span className="shrink-0 text-xs font-normal text-primary">{actionLabel}</span>
          )}
        </button>
        {/* The button's subtree is read as its name, so the changing answer is
            announced from here, where a live region is not flattened. */}
        <p id={statusId} role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>
    );
  }

  // A browser that already has the app has nothing to install, whichever
  // channel it would have used.
  if (isInstalled) return null;

  if (channel === 'android-apk') {
    const apkUrl = manifest?.apkUrl ?? null;

    // No readable manifest means no link: a row that expands into nothing is
    // worse than no row.
    if (!apkUrl) return null;

    return (
      <InstallRow
        as="link"
        href={apkUrl}
        icon={Smartphone}
        label="تنزيل تطبيق الأندرويد"
        description={
          manifest?.versionName ? `ملف APK — الإصدار ${manifest.versionName}` : 'ملف APK'
        }
      />
    );
  }

  if (channel === 'ios-steps') {
    return (
      <InstallRow
        as="hint"
        icon={Share2}
        label={INSTALL_LABEL}
        description="من زر المشاركة ← إضافة إلى الشَّاشة الرَّئيسيَّة"
      />
    );
  }

  if (channel === 'macos-steps') {
    return (
      <InstallRow
        as="hint"
        icon={MonitorSmartphone}
        label={INSTALL_LABEL}
        description="من قائمة ملف ← إضافة إلى Dock"
      />
    );
  }

  // The browser's own prompt, where it has one. A Chromium that has not offered
  // it yet (first visit, criteria not met) gets no row rather than a button that
  // would do nothing.
  if (channel !== 'browser-prompt' || !canInstall) return null;

  return (
    <InstallRow
      as="button"
      onClick={() => void promptInstall()}
      icon={MonitorSmartphone}
      label={INSTALL_LABEL}
      description="أضِف الموقع إلى شاشتك الرَّئيسيَّة"
    />
  );
}

/**
 * One row, one install. Three shapes share it: the APK link and the browser
 * prompt are actions and end with the arrow; the Safari hint is a written
 * instruction, so it stays a plain block — no focus ring, no hover, nothing to
 * tap that would go nowhere.
 */
function InstallRow(
  props:
    | {
        as: 'link';
        href: string;
        icon: LucideIcon;
        label: string;
        description: string;
      }
    | {
        as: 'button';
        onClick: () => void;
        icon: LucideIcon;
        label: string;
        description: string;
      }
    | {
        as: 'hint';
        icon: LucideIcon;
        label: string;
        description: string;
      }
) {
  const body = (
    <span className="flex min-w-0 items-start gap-2.5">
      <props.icon className="mt-0.5 w-4 h-4 shrink-0 text-primary" />
      <span className="min-w-0">
        <span className="block truncate">{props.label}</span>
        <span className="mt-0.5 block text-[11px] font-normal leading-relaxed text-muted-foreground">
          {props.description}
        </span>
      </span>
    </span>
  );

  if (props.as === 'hint') {
    return (
      <div
        className={cn(
          rowClasses,
          'cursor-default hover:border-border/50 hover:bg-card/60 hover:text-foreground'
        )}
      >
        {body}
      </div>
    );
  }

  const arrow = (
    <span className="text-primary/70 opacity-0 -translate-x-1 transition-safe duration-150 ease-out group-hover:opacity-100 group-hover:translate-x-0">
      ←
    </span>
  );

  if (props.as === 'link') {
    return (
      <a href={props.href} download className={rowClasses}>
        {body}
        {arrow}
      </a>
    );
  }

  return (
    <button type="button" onClick={props.onClick} className={rowClasses}>
      {body}
      {arrow}
    </button>
  );
}
