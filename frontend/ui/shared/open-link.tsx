'use client';

import { ExternalLink } from 'lucide-react';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';

// The helpers' names come from the OAuth handoff; on Android the plugin they
// call is @capacitor/browser, i.e. a Custom Tab, which is what a link wants.
import { canOpenInSystemBrowser, openInSystemBrowser } from '@/frontend/shared/native-shell';
import { classifyLink, isSupportedDeepLink } from '@/shared/text/link';

/**
 * The one place a written address becomes a press (issue #2230).
 *
 * On the site an external address opens a new tab with no referrer — the same
 * behaviour the anchors had. Inside the shell it goes to `@capacitor/browser`,
 * i.e. a Chrome Custom Tab: the third-party page gets its own browser process,
 * never the WebView that holds our Supabase cookies and the native bridge. A
 * small companion action offers the system browser in the same place for a
 * member who wants out of the in-app browser, the way WhatsApp and Telegram do.
 *
 * Capacitor's own navigation guard already sends off-origin loads to the system
 * browser, so the explicit action uses a plain `window.open` — no new native
 * plugin and no copy of the browser package's JavaScript in the bundle.
 */
const REL = 'noopener noreferrer nofollow ugc';
const WINDOW_FEATURES = 'noopener,noreferrer';
const EXTERNAL_LABEL = 'فتح في المتصفح الخارجي';

export function OpenLink({
  href,
  children,
  className,
  dir = 'ltr',
}: {
  href: string;
  children: ReactNode;
  className?: string;
  dir?: 'ltr' | 'auto';
}) {
  // The first paint is the safe web anchor on both server and client. The
  // origin and the bridge are known only after hydration, so that is when the
  // in-app browser and its companion action take over.
  const [origin, setOrigin] = useState<string | null>(null);
  const [native, setNative] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
    setNative(canOpenInSystemBrowser());
  }, []);

  const kind = origin === null ? 'external' : classifyLink(href, origin);

  if (kind === 'deep' && !isSupportedDeepLink(href)) {
    // An address no app can answer stays the writer's text. It is never put in
    // an href, which is where a `javascript:` or `data:` URL would run.
    return <span className={className}>{children}</span>;
  }

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (kind !== 'external' || !native) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void openInSystemBrowser(href).then((opened) => {
      if (!opened) window.open(href, '_blank', WINDOW_FEATURES);
    });
  };

  return (
    <>
      <a
        href={href}
        dir={dir}
        // Internal addresses stay in this tab; deep links keep the platform's
        // own handler. Only external ones open a new tab when there is no bridge.
        target={kind === 'external' ? '_blank' : undefined}
        rel={kind === 'external' ? REL : undefined}
        onClick={onClick}
        className={className}
      >
        {children}
      </a>
      {kind === 'external' && native ? (
        <button
          type="button"
          aria-label={EXTERNAL_LABEL}
          title={EXTERNAL_LABEL}
          onClick={() => {
            // On Android Capacitor sees an off-origin load and hands it to
            // ACTION_VIEW; on the site it is an ordinary new tab.
            window.open(href, '_blank', WINDOW_FEATURES);
          }}
          className="ms-0.5 inline-flex align-baseline text-muted-foreground hover:text-foreground"
        >
          <ExternalLink size={11} aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}
