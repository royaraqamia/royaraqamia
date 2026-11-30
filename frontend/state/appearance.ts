/**
 * The site's appearance, owned by the browser rather than the account (ADR-0239).
 *
 * Three values are stored because "follow the system" is a choice a member can
 * come back to without a storage migration. The root layout bootstraps the same
 * resolution before first paint, so a stored light preference never flashes the
 * dark page; the Android shell is dark-only and reads none of this.
 */

export type Appearance = 'light' | 'dark' | 'system';
export type ResolvedAppearance = 'light' | 'dark';

export const APPEARANCE_STORAGE_KEY = 'roy-appearance';
export const APPEARANCE_DEFAULT: Appearance = 'dark';
export const APPEARANCE_THEME_COLOR = {
  dark: '#0f172a',
  light: '#f8f9fc',
} as const;

export function isAppearance(value: unknown): value is Appearance {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function readAppearance(storage: Storage | null | undefined): Appearance {
  try {
    const value = storage?.getItem(APPEARANCE_STORAGE_KEY);
    return isAppearance(value) ? value : APPEARANCE_DEFAULT;
  } catch {
    return APPEARANCE_DEFAULT;
  }
}

/** A missing or unsupported matchMedia means "not dark", which keeps the default. */
export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveAppearance(
  appearance: Appearance,
  prefersDark: boolean
): ResolvedAppearance {
  if (appearance === 'system') return prefersDark ? 'dark' : 'light';
  return appearance;
}

/** One writer of the two signals the stylesheets read: `.dark` and `data-theme`. */
export function applyAppearance(resolved: ResolvedAppearance, root?: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  const element = root ?? document.documentElement;
  element.setAttribute('data-theme', resolved);
  element.classList.toggle('dark', resolved === 'dark');
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) themeColor.content = APPEARANCE_THEME_COLOR[resolved];
}

/**
 * Inlined in the root layout's `<head>`. It deliberately repeats the resolution
 * rather than importing a module: the page must be painted in the right theme
 * before any JavaScript chunk arrives. Keep it in step with the functions above.
 */
export const APPEARANCE_BOOTSTRAP = `(function(){try{var k='${APPEARANCE_STORAGE_KEY}',v=localStorage.getItem(k),a=v==='light'||v==='system'?v:'${APPEARANCE_DEFAULT}',d=a==='system'?window.matchMedia('(prefers-color-scheme: dark)').matches:a==='dark',r=document.documentElement,m=document.querySelector('meta[name="theme-color"]');r.setAttribute('data-theme',d?'dark':'light');r.classList.toggle('dark',d);if(m)m.content=d?'${APPEARANCE_THEME_COLOR.dark}':'${APPEARANCE_THEME_COLOR.light}';}catch(e){}})();`;
