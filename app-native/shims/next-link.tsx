/**
 * `next/link` for the app target (#2504).
 *
 * A `Link` is an anchor and a client-side step. The bundled document has no App
 * Router, so the step is the shim router's (`./next-navigation`): a query write
 * stays in the document, a different path is a crossing.
 *
 * Everything a member can inspect stays an ordinary `<a href>`: the address the
 * link names, the target, the modifiers (a long-press copies a real URL) and the
 * middle-click all behave as they do on the site. Only the plain left click is
 * intercepted, and only where the router has an answer.
 */

import { forwardRef, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

import { useRouter } from './next-navigation';

/** Next's object form of an href; the string form covers almost every call site. */
interface UrlObject {
  pathname?: string | null;
  query?: Record<string, string | number | boolean | null | undefined> | string;
  hash?: string | null;
}

export type NativeHref = string | UrlObject;

export function hrefOf(href: NativeHref): string {
  if (typeof href === 'string') return href;

  const pathname = href.pathname ?? '/';
  const params = new URLSearchParams();
  if (typeof href.query === 'string') {
    return `${pathname}${href.query.startsWith('?') ? '' : '?'}${href.query}${href.hash ?? ''}`;
  }
  for (const [key, value] of Object.entries(href.query ?? {})) {
    if (value !== null && value !== undefined) params.set(key, String(value));
  }
  const search = params.toString();
  return `${pathname}${search ? `?${search}` : ''}${href.hash ?? ''}`;
}

export interface NativeLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  href: NativeHref;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  children?: ReactNode;
}

export const Link = forwardRef<HTMLAnchorElement, NativeLinkProps>(function Link(
  { href, replace, scroll: _scroll, prefetch: _prefetch, onClick, target, children, ...rest },
  ref
) {
  const router = useRouter();
  const hrefString = hrefOf(href);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    // The browser's own answer is right for every non-plain click.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    if (target && target !== '_self') return;
    if (/^[a-z]+:/i.test(hrefString) && !hrefString.startsWith(`${location.origin}`)) return;

    event.preventDefault();
    if (replace) router.replace(hrefString);
    else router.push(hrefString);
  };

  return (
    <a {...rest} ref={ref} href={hrefString} target={target} onClick={handleClick}>
      {children}
    </a>
  );
});

export default Link;
