import { shellVersionFromUserAgent } from '@/shared/app-update';
import { NATIVE_OAUTH_CALLBACK_URL } from '@/shared/contracts/auth-constants';
import { logger } from '@/frontend/shared/logger';

/**
 * The Capacitor Android shell loads this app over the web, so "am I inside the
 * app?" has to be answered from the bridge Capacitor injects, not from the
 * build.
 *
 * The bridge is read off `window.Capacitor` instead of imported: importing
 * `@capacitor/core` would ship the runtime in every page's bundle for a boolean
 * that is false for every web visitor, and native plugins are reached through
 * `Capacitor.Plugins` rather than their npm packages for the same reason (the
 * package's JavaScript is web implementation we never run — the shell is native).
 * If the bridge is missing — including the upstream case where Capacitor fails to
 * inject it into a remote document (ionic-team/capacitor#7454) — everything here
 * degrades to plain web behaviour rather than throwing.
 */
interface BrowserPlugin {
  open?: (options: { url: string }) => Promise<unknown>;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  /** Registered by the native layer; only present inside the shell. */
  Plugins?: Record<string, unknown>;
}

/**
 * Where the system browser hands a finished OAuth flow back to the app. Defined
 * once, in `shared/contracts/auth-constants.ts`, beside the server that sends the flow
 * there; the Android intent filter is the third place that must agree.
 */
export const NATIVE_AUTH_CALLBACK_URL = NATIVE_OAUTH_CALLBACK_URL;

function bridge(): CapacitorBridge | undefined {
  return (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
}

/**
 * The shell also names itself in the WebView's user agent, which the page can
 * read even when the bridge was not injected into this document
 * (ionic-team/capacitor#7454). The install section already relies on that token
 * for the same reason; sign-in must not be the one place that trusts the bridge
 * alone and silently falls back to the browser's behaviour.
 */
function hasShellUserAgent(): boolean {
  if (typeof navigator === 'undefined') return false;
  return shellVersionFromUserAgent(navigator.userAgent) !== null;
}

/** True only inside the native shell — always false in a browser. */
export function isNativeApp(): boolean {
  const capacitor = bridge();
  if (typeof capacitor?.isNativePlatform === 'function') {
    try {
      if (capacitor.isNativePlatform() === true) return true;
    } catch {
      // A bridge that cannot answer is no better than one that never arrived.
    }
  }
  return hasShellUserAgent();
}

export function nativePlatform(): 'android' | 'ios' | 'web' {
  const platform = bridge()?.getPlatform?.();
  return platform === 'android' || platform === 'ios' ? platform : 'web';
}

/**
 * Reads a plugin off the injected bridge. `undefined` when there is no shell or
 * the plugin is not installed, so callers degrade to plain web behaviour
 * instead of throwing on a missing bridge.
 */
export function nativePlugin<T>(name: string): T | undefined {
  const plugin = bridge()?.Plugins?.[name];
  return typeof plugin === 'object' && plugin !== null ? (plugin as T) : undefined;
}

/**
 * Whether the system-browser handoff is actually available. A user agent can
 * say "shell" on a document the bridge never reached, and a plugin can only be
 * read off that bridge — so this is the question the caller must ask before it
 * names `royar://` as an OAuth callback it cannot open.
 */
export function canOpenInSystemBrowser(): boolean {
  const browser = nativePlugin<BrowserPlugin>('Browser');
  return isNativeApp() && typeof browser?.open === 'function';
}

/**
 * Opens a URL outside the WebView, in the system browser. Resolves `false` when
 * there is no shell or the plugin call fails, so callers can fall back to an
 * ordinary navigation instead of leaving a dead button.
 */
export async function openInSystemBrowser(url: string): Promise<boolean> {
  if (!canOpenInSystemBrowser()) return false;
  const browser = nativePlugin<BrowserPlugin>('Browser');
  if (!browser?.open) return false;

  try {
    await browser.open({ url });
    return true;
  } catch (error) {
    logger.warn('Failed to open the system browser', { error: String(error) });
    return false;
  }
}
