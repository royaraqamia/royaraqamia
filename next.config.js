const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
});

const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const { withSentryConfig } = require('@sentry/nextjs/config');
const { buildCsp, IMAGE_HOSTS } = require('./shared/contracts/csp.cjs');

/**
 * The Sentry release, read from the same generated module the app reports with
 * (`backend/config/generated/app-version.ts`), so an uploaded sourcemap and the
 * event it describes can never name different releases.
 *
 * It used to be `v<package.json version>`, with the release workflow naming the
 * git tag the same thing. The web has no releases any more (ADR-0089), and the
 * runtime release is now `<semver>+build.<count>.<sha>` — a deploy identity, not
 * a version anybody installs. A prefix that differed would leave every event
 * without sourcemaps, which is the failure this replaces.
 *
 * `prebuild` regenerates the module before `next build`, so this reads a file
 * this build wrote. A missing file (a checkout mid-repair) degrades to the
 * package version rather than breaking the build.
 */
const sentryRelease = () => {
  if (process.env.SENTRY_RELEASE) return process.env.SENTRY_RELEASE;
  try {
    const generated = readFileSync(
      join(__dirname, 'backend', 'config', 'generated', 'app-version.ts'),
      'utf8'
    );
    const match = /releaseVersion:\s*'([^']+)'/.exec(generated);
    if (match) return match[1];
  } catch {
    // Fall through: a build must not fail because the generated file is absent.
  }
  return `web-${require('./package.json').version}`;
};

/**
 * The upload paths and the built-in optimizer share one pixel ceiling
 * (`shared/contracts/images.ts`). Config is CommonJS, so read the number the
 * contract declares instead of repeating it here (#1787).
 */
const imageMaxPixels = () => {
  const source = readFileSync(join(__dirname, 'shared', 'contracts', 'images.ts'), 'utf8');
  const match = /export const IMAGE_MAX_PIXELS = ([\d_]+);/.exec(source);
  if (!match) throw new Error('IMAGE_MAX_PIXELS is missing from shared/contracts/images.ts');
  return Number(match[1].replaceAll('_', ''));
};

/**
 * The Content-Security-Policy, generated from one list of sources
 * (`shared/contracts/csp.cjs`, #2391).
 *
 * `connect-src` carried bare `wss:`/`ws:` and `img-src` a bare `https:` — an
 * allowlist that named every host on the scheme, so a script injected into a
 * document could reach any server at all. The module names the origins the app
 * actually uses and the test beside it refuses a source that is not a keyword
 * or a full origin. It also feeds `images.remotePatterns` below, so an image
 * host is declared once.
 *
 * @type {import('next').NextConfig}
 */
const csp = buildCsp({ development: process.env.NODE_ENV === 'development' });

// Validate required env vars at build time
const requiredEnvVars = ['NEXT_PUBLIC_WHATSAPP_PHONE'];
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    throw new Error(`Missing required environment variable: ${envVar}`);
  }
}

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['motion'],
  // The server-rendered PDF fallback loads this native canvas through a dynamic
  // import; keep it out of the webpack bundle so it resolves its platform
  // binary from node_modules at runtime, the same way sharp does.
  serverExternalPackages: ['@napi-rs/canvas'],
  experimental: {
    // Every client navigation/prefetch that misses this cache is a full RSC
    // function invocation. On Hobby the Fluid Active CPU budget (4h/month) is
    // the binding limit, so the client cache is the cheapest place to remove
    // invocations: 30s/300s was refetching shared layouts constantly on a site
    // whose data changes on publish (tag-invalidated), not on a timer.
    staleTimes: {
      dynamic: 120,
      static: 1800,
    },
    // Next sizes its build worker pool from the machine's core count. Render's
    // build machines report many cores, so the first deploy ran
    // "Collecting page data using 47 workers" and died on
    // "Ran out of memory (used over 8GB)". Two workers build the same pages,
    // just not simultaneously; the flag stays off everywhere else so a local
    // build keeps the parallelism it can afford.
    cpus: process.env.RENDER ? 2 : undefined,
    // Expand lucide-react named imports to per-icon modules so only used
    // glyphs are bundled instead of the barrel's icon map.
    optimizePackageImports: ['lucide-react'],
    // Defence in depth for every image that still uses Next's built-in
    // optimizer. sharp's own default (268 MP, about 1 GiB of RGBA) is far above
    // this container; uploads enforce the same number before Storage (#1787).
    imgOptMaxInputPixels: imageMaxPixels(),
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // Keep files that can never be `require`d at runtime out of the traced set
  // copied into each function bundle: source maps, test files, and package
  // metadata. Note this is defensive, not the storage fix — Functions Storage on
  // Hobby (10 GB) is dominated by the *number* of retained deployments, which is
  // what `.github/workflows/prune-deployments.yml` addresses. The broad
  // `test/`+`docs/` directory patterns are deliberately left out: some packages
  // ship runtime files in those directories, and the saving is unmeasured.
  outputFileTracingExcludes: {
    '/*': [
      '**/*.map',
      '**/*.test.*',
      '**/*.spec.*',
      '**/__tests__/**',
      '**/{README,CHANGELOG,LICENSE,license}*',
    ],
  },
  // The assistant's specialist tools read the vendored roster at request time
  // (`backend/services/chat/agency-skills.ts`); Next ships only what a function
  // reaches, so the tree is named here. The terminal and the Telegram bot read
  // the same directory from the checkout (ADR-0137).
  //
  // The Quran and Athkar reads are the same shape (#1430): the turn's tools read
  // `public/quran/**` (the sura files and the built search asset) and
  // `data/athkar/**` at request time, and neither tree is copied into a function
  // unless it is named. Without these two lines the tools work locally — the
  // files are in the working directory — and 500 on the deployed function, which
  // is exactly the failure the local gate cannot see.
  outputFileTracingIncludes: {
    '/api/chats/**': [
      './.opencode/skills/agency/**',
      // The turn's Quran tools read these three trees, not `audio/` or
      // `tafsir/`: only what a tool reaches belongs in the function bundle.
      './public/quran/meta/**',
      './public/quran/surah/**',
      './public/quran/search/**',
      './data/athkar/**',
    ],
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    // Optimized variants are content-addressed by URL; a long TTL lets the
    // CDN serve repeat requests without re-validating against the origin.
    minimumCacheTTL: 86400,
    remotePatterns: IMAGE_HOSTS.map((hostname) => ({ protocol: 'https', hostname })),
  },
  async redirects() {
    // The public blog was renamed to Community. Preserve inbound links and
    // SEO equity with a permanent redirect from the old paths.
    //
    // The product dashboards moved from `/<product>/app` to `/<product>` when
    // their marketing landing pages were removed. Keep old bookmarks and
    // indexed URLs working with a permanent redirect.
    const productAppRedirects = ['linksnap', 'habitflow', 'spendtrack'].flatMap((product) => [
      {
        source: `/${product}/app`,
        destination: `/${product}`,
        permanent: true,
      },
      {
        source: `/${product}/app/:path*`,
        destination: `/${product}/:path*`,
        permanent: true,
      },
    ]);

    return [
      // The notification centre is the alerts feed alone (ADR-0244): its old
      // `?tab=` addresses keep working, and the conversations list is the Chats
      // destination at `/chats`. They live in `proxy.ts`, not here, because
      // Next forwards a request's query string onto a redirect destination —
      // `/notifications` -> `/notifications` matched itself forever with
      // `tab=alerts` still attached, and `/chats` kept `tab=chats`.
      // Public documents answer at their own clean paths (SEO registry,
      // `shared/contracts/seo-surfaces.ts`): a crawler gets a 200 with a
      // canonical, title and JSON-LD instead of a 307 to `/?tab=/...`. The UI
      // still opens every surface as a tab of Home — no door was added.
      //
      // LinkSnap is the one product with no standalone `page.tsx`: its root is
      // still a tab, and only its public unlock form has its own address.
      {
        source: '/linksnap',
        destination: '/?tab=/linksnap',
        permanent: false,
      },
      {
        source: '/blog',
        destination: '/community',
        permanent: true,
      },
      {
        source: '/blog/:path*',
        destination: '/community/:path*',
        permanent: true,
      },
      {
        // The Community tab opens the public hub now (#2045). Old bookmarks,
        // the old canonical and links from other sites keep working in one
        // permanent hop; the personal feed has its own URL instead.
        source: '/community/explore',
        destination: '/community',
        permanent: true,
      },
      // The release-notes page is gone: an installed shell and an old bookmark
      // both land on the account page instead of a 404 (ADR-0124).
      {
        source: '/account/changelog',
        destination: '/account',
        permanent: true,
      },
      // BlogPress retired as a UI door along with its account page. Old links
      // land on the Community feed, where writing and the owner's actions live.
      {
        source: '/blogpress/:path*',
        destination: '/community',
        permanent: true,
      },
      // The Downloader product is retired: nothing is sold and no surface draws
      // it, so `/downloader` stops being a page. Its document was a data-free
      // client shell that pulled the whole feature in after load, and the
      // runtime weight gate priced it at ~280 KB for a route nobody could reach
      // (#1948). A permanent redirect keeps an old bookmark off a 404.
      {
        source: '/downloader',
        destination: '/',
        permanent: true,
      },
      ...productAppRedirects,
    ];
  },
  async rewrites() {
    // The signed APK is served from our own origin, not from the GitHub release
    // that also carries it as an archive: release assets are unreachable from at
    // least one country this app has users in, and an update that cannot be
    // downloaded is not an update (ADR-0047).
    //
    // A rewrite still, because the public URL must not move: the manifest a
    // shell follows names `/android/<version>.apk`, and an installed device
    // compares against it (ADR-0047). What the rewrite targets changed on
    // 2026-12-13: it used to point straight at the storage object, and that
    // object comes back with the bucket's own `Set-Cookie` (`__cf_bm`,
    // `Domain=supabase.co`) — a response that sets a cookie is never stored by
    // Cloudflare, so the APK cache rule could not cache a byte and every install
    // went to Supabase (#2451). It now points at our own streaming route, which
    // answers with the bytes and this app's headers only, so the edge keeps a
    // version for a year.
    //
    // A handler is affordable here and was not on Vercel: the 4.5 MB function
    // body cap that chose a rewrite (ADR-0047) belonged to that host, and the
    // origin runs the app directly. The `:file(.*\.apk)` constraint keeps the
    // rule to the one shape the manifest names; `/android/latest.json` is a file
    // in `public/`, and filesystem routes are matched before rewrites, so the
    // manifest is never proxied.
    return [
      {
        source: '/unlock/:code',
        destination: '/linksnap/unlock/:code',
      },
      {
        source: '/android/:file(.*\\.apk)',
        destination: '/android-download/:file',
      },
      // The bundle channel's artifact (ADR-0282, #2511) is served by the same
      // streaming route, so its URL stays on our origin beside the APK.
      {
        source: '/android/:file(app-bundle-.*\\.zip)',
        destination: '/android-download/:file',
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          {
            key: 'Permissions-Policy',
            // `camera=(self)` is what the Scanner (ADR-0035) and the chat
            // composer's viewfinder need (ADR-0267), and `microphone=(self)` is
            // what a chat voice note needs (ADR-0127): an empty allowlist
            // (`microphone=()`) refused the recorder in every browser and in the
            // shell's own WebView, which reads the same header. `geolocation`
            // is the same story for a shared point: the browser reads this
            // header before it draws a permission prompt, and
            // `geolocation=()` refused it without asking. `self`, never `*`: a
            // wildcard would let any third-party frame we ever embed borrow a
            // visitor's camera, microphone or position. Nothing else is granted.
            value: 'camera=(self), microphone=(self), geolocation=(self), payment=()',
          },
        ],
      },
      // The feed is the member's own rows (`app/community/following/page.tsx`
      // is `force-dynamic`), so it must never reach a shared cache. The old rule
      // here was `public, s-maxage=300` over all of `/community/:path*`, which
      // matched the feed itself: harmless only while nothing cached HTML at the
      // edge, and a cross-member leak the moment something did (ADR-0175).
      //
      // `/community` and `/community/[slug]` are public and keep the cache
      // headers their own pages declare, so they are deliberately absent here —
      // a config rule would only override them (issue #2045).
      {
        source: '/community/following',
        headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
      },
      // The account area is the member's, and its pages are data-free shells:
      // the guard and every read live on the client, so the document is the same
      // bytes for everyone and Next marks it `s-maxage=31536000` (ADR-0221). The
      // public rule deliberately does not match `/account`, so that promise went
      // unkept and every open reached the origin. The area keeps one posture:
      // `private`, the same as the feed and the two children that were already
      // `force-dynamic`. A future account page that renders a member's row into
      // the HTML is then private by default rather than cached by a widened
      // pattern (ADR-0175), and `check:edge` fails a private path whose header
      // promises a shared cache.
      //
      // `private` is the shared-cache half only. The device's own service-worker
      // cache still owns these shells (ADR-0031's #448 amendment), so the value
      // must stay storable there: `public/sw-routing.js` refuses `no-store` and
      // `no-cache`, and answers `private` by keeping the copy. `no-store` here
      // would empty the account subtree out of Cache Storage while a document a
      // previous build left behind could never be replaced (#1985).
      {
        source: '/account',
        headers: [{ key: 'Cache-Control', value: 'private, max-age=0, must-revalidate' }],
      },
      {
        source: '/account/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, max-age=0, must-revalidate' }],
      },
      // The composer is a prerendered data-free shell, but the address beside it
      // (`?to=<handle>`) names a person to write to, so it is not a document the
      // edge mints (ADR-0187's 2026-12-13 amendment; the list and the picker
      // are). Its own build output would promise `s-maxage`; this is the header
      // that agrees with the rule instead, and `private` (not `no-store`) is
      // what lets the device's worker replace its copy (#1985). The thread,
      // `/chats/[id]`, is `force-dynamic` and already answers for itself.
      {
        source: '/chats/new',
        headers: [{ key: 'Cache-Control', value: 'private, max-age=0, must-revalidate' }],
      },
      // The homepage is fully static (prerendered at build); let the CDN serve
      // it without re-validating while SWR keeps it fresh in the background.
      {
        source: '/',
        headers: [
          { key: 'Cache-Control', value: 'public, s-maxage=3600, stale-while-revalidate=86400' },
        ],
      },
      // The manifest's icon URLs are content-versioned, but the manifest file
      // itself must be re-read on every visit so an installed app notices the
      // new URLs. Never let the browser serve a cached copy.
      {
        source: '/manifest.json',
        headers: [{ key: 'Cache-Control', value: 'no-cache, must-revalidate' }],
      },
      // The roster's static half (#2328): a catalogue document's URL carries
      // its content hash, so a deploy is the only thing that can change its
      // bytes and the browser may keep it forever. The pointer beside it is the
      // one file that must be re-read — it names the current hash.
      {
        source: '/catalogue/:file(.*\\.json)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/catalogue.json',
        headers: [{ key: 'Cache-Control', value: 'no-cache, must-revalidate' }],
      },
      // The vendored Tafsir (#320): every URL the reader asks for carries
      // `?v=<sha256 first 8>` of the file it names, so a re-vendor is a new key in
      // every cache rather than a stale body, and the bytes never change under a
      // given version.
      {
        source: '/quran/tafsir/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      // The service worker and the three files it imports must never be served
      // stale: a browser holding an old `/sw.js` keeps running the old worker
      // until every tab closes. The header is declared here, in the file the
      // server that sends it reads (ADR-0174, ADR-0221); a second definition in a
      // host config produced conflicting `Cache-Control` values once already.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/sw-version.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      {
        source: '/sw-push-config.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      {
        source: '/sw-precache.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
      // A version's bytes never change, and the filename carries the version, so
      // a repeat download can be served from the edge without revalidating and
      // without ever handing out the wrong file. Declared on the route that
      // answers the rewrite (`app/android-download/[file]/route.ts`), not here: a
      // config rule would add a second `Cache-Control` beside the handler's and
      // one of the two would be the edge's answer by luck. The manifest at
      // `/android/latest.json` is deliberately not covered — it has to be
      // re-read every time.
      {
        source: '/:path*.webp',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.png',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.ttf',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.woff2',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.svg',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.ico',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/:path*.manifest',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
    ];
  },
};

// Uploads need all three, not just the token: the plugin fails the build when a
// token is present but the org or project is blank, and the build host where
// that happens (Render) is the one nobody can rebuild by hand.
const sentryUpload = Boolean(
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
);

const sentryWebpackPluginOptions = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  // Name releases after the deploy the app itself reports
  // (`<semver>+build.<count>.<sha>`), so uploaded sourcemaps and the events
  // they describe reference one release. See `sentryRelease` above.
  release: sentryRelease(),
  silent: true,
  dryRun: !sentryUpload,
  // Source maps are only useful if they are uploaded. Without the credentials
  // there is nothing to upload, so skip generating them (`.next/server` was 77%
  // maps on a local build) — those bytes otherwise land in every deployment's
  // payload. With them, upload then delete the maps from the output.
  sourcemaps: sentryUpload ? { deleteSourcemapsAfterUpload: true } : { disable: true },
  // Client events are tunnelled through `/monitoring`, one server request per
  // event on whichever host serves the site (the CSP forbids direct sentry.io
  // calls, so the tunnel stays). Keeping it cheap is a sampling problem — see
  // the client trace rate in frontend/shared/sentry.ts.
  tunnelRoute: '/monitoring',
  // Middleware runs on nearly every request here, so Sentry's per-invocation
  // transaction wrapping is the most expensive place it can be enabled. The
  // middleware only reads cookies and geo headers; errors there surface
  // through the route handlers anyway.
  autoInstrumentMiddleware: false,
  // Annotating every JSX element with data-sentry-* attributes inflates the RSC
  // payload and the client chunks; we do not use component-name search.
  reactComponentAnnotation: { enabled: false },
  // The daily rates refresh is already covered by its own logging.
  automaticVercelMonitors: false,
  webpack: {
    // NOTE: `hideSourceMaps`, `widenClientFileUpload`, `reactComponentAnnotation`
    // and `automaticVercelMonitors` do not live here in SDK v11 — the previous
    // values were silently ignored. See the top-level options above.
    treeshake: { removeDebugLogging: true },
  },
};

// The plugin is not host-specific: it builds the `/monitoring` tunnel and
// uploads the source maps, and the image runs the result on `next start` where the
// tunnel rewrite is served like any other. Skipping it there left the client SDK
// posting to `ingest.sentry.io`, which `connect-src` blocks (#1373).
/** `RENDER=1` is set by the Dockerfile, not by a host: it means "a production build". */
const sentryBuildHost = Boolean(process.env.RENDER);
module.exports = sentryBuildHost
  ? withSentryConfig(withBundleAnalyzer(nextConfig), sentryWebpackPluginOptions)
  : withBundleAnalyzer(nextConfig);
