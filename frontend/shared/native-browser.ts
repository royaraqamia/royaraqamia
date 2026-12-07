/**
 * The Browser plugin, read straight off the injected bridge (issue #2230).
 *
 * `native-shell.ts` already knows the bridge, but it also carries the OAuth
 * callback contract and a logger, and a link can appear in almost any route —
 * importing that module here would put those dependencies in every page's
 * client bundle. This is only the question a link asks: can the in-app browser
 * take this address instead of the document? No imports, no build-time flag.
 */

interface BrowserPlugin {
  open?: (options: { url: string }) => Promise<unknown>;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  Plugins?: { Browser?: BrowserPlugin };
}

function bridge(): CapacitorBridge | undefined {
  return (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
}

/** True only when the shell and its Browser plugin can both answer. */
export function canOpenInAppBrowser(): boolean {
  const capacitor = bridge();
  if (typeof capacitor?.isNativePlatform !== 'function') return false;
  try {
    return (
      capacitor.isNativePlatform() === true &&
      typeof capacitor.Plugins?.Browser?.open === 'function'
    );
  } catch {
    // A bridge that throws is no better than one that never arrived.
    return false;
  }
}

/**
 * Opens a URL in the platform's in-app browser (a Chrome Custom Tab on
 * Android). Resolves `false` so the caller can fall back to a new tab.
 */
export async function openInAppBrowser(url: string): Promise<boolean> {
  if (!canOpenInAppBrowser()) return false;
  try {
    await bridge()?.Plugins?.Browser?.open?.({ url });
    return true;
  } catch {
    return false;
  }
}
