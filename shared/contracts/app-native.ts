/**
 * The bundled app target's shared facts.
 *
 * The target compiles the same React tree a second time into a document the APK
 * carries, and the WebView serves it from `https://localhost` while every live
 * read still addresses `https://royaraqamia.com` (ADR-0281). Three places have
 * to agree on that boundary — the document's diagnostics, the launch report's
 * `localOrigin`, and the server's CORS allowlist — so the origin is named once,
 * here.
 *
 * Nothing in this module reads the bundle. It is imported by the app target and
 * by the server route that accepts its beacon.
 */

/** Where the APK's own document is served from. Capacitor's local scheme, never the site. */
export const BUNDLED_ORIGIN = 'https://localhost';

/**
 * Whether an `Origin` header names the bundle. Compared as a parsed origin, not
 * as a string prefix, so `https://localhost.evil.example` is not the bundle.
 */
export function isBundledOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    return new URL(origin).origin === BUNDLED_ORIGIN;
  } catch {
    return false;
  }
}

/** One bundled route pattern, and the document that draws it. */
export interface NativeBundledRoute {
  /** The route the member can open, e.g. `/cards/[deckId]`. */
  pattern: string;
  /**
   * The document that draws it. The door draws the ten app tabs, so a tab's
   * pattern points at `/`; the rest point at themselves.
   */
  draws: string;
}

/** One route the app leaves to the site, with the rule that keeps it there. */
export interface NativeRemoteRoute {
  pattern: string;
  why: string;
}

/** One document the app target builds, served at `path`. */
export interface NativeDocument {
  /** The URL path the document answers. `/` is the app's door. */
  path: string;
  /** The directory under `app-native/entries/` that holds its `index.html`. */
  entry: string;
  /**
   * What the document is. `instrument` is a screen for the owner's device
   * passes, never one a release opens for members: `check:native-release`
   * refuses a bundle whose `/` is an instrument. Phase 2 turns `/` into `app`.
   */
  kind: 'app' | 'instrument';
  why: string;
}

/** The manifest the Vite build, the graph gate and the phone all read. */
export interface NativeManifest {
  version: 1;
  documents: NativeDocument[];
  bundled: NativeBundledRoute[];
  remote: NativeRemoteRoute[];
}
