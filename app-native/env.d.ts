/**
 * The app target's build-time constants.
 *
 * `vite.native.config.ts` defines `__NATIVE_SITE_ORIGIN__` from the same
 * `NEXT_PUBLIC_SITE_URL` the site inlines, so the bundled document addresses
 * the live origin without hard-coding a second spelling of it.
 */
declare const __NATIVE_SITE_ORIGIN__: string;
