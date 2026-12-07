'use client';

import type { MouseEvent, ReactNode } from 'react';

import { canOpenInAppBrowser, openInAppBrowser } from '@/frontend/shared/native-browser';
import { classifyLink, isSupportedDeepLink } from '@/shared/text/link';

/**
 * The one place a written address becomes a press (issue #2230).
 *
 * On the site an external address opens a new tab with no referrer — the same
 * behaviour the anchors had. Inside the shell it goes to `@capacitor/browser`,
 * i.e. a Chrome Custom Tab: the third-party page gets its own browser process,
 * never the WebView that holds our Supabase cookies and the native bridge. The
 * Custom Tab's own menu offers the explicit "open in browser" action, the way
 * the platform does for every other app's in-app browser.
 *
 * This stays small on purpose: the bridge is read only when a link is pressed,
 * and the browser package's JavaScript is never imported (the shell is native).
 * A resolver or a second bundle here would price every route that shows text.
 */
const REL = 'noopener noreferrer nofollow ugc';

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
  const kind =
    typeof window === 'undefined' ? 'external' : classifyLink(href, window.location.origin);

  if (kind === 'deep' && !isSupportedDeepLink(href)) {
    // An address no app can answer stays the writer's text. It is never put in
    // an href, which is where a `javascript:` or `data:` URL would run.
    return <span className={className}>{children}</span>;
  }

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      kind !== 'external' ||
      !canOpenInAppBrowser() ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void openInAppBrowser(href).then((opened) => {
      if (!opened) window.open(href, '_blank', 'noopener,noreferrer');
    });
  };

  return (
    <a
      href={href}
      dir={dir}
      target={kind === 'external' ? '_blank' : undefined}
      rel={kind === 'external' ? REL : undefined}
      onClick={onClick}
      className={className}
    >
      {children}
    </a>
  );
}
