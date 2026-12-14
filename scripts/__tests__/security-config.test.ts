import { createRequire } from 'node:module';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

const ROOT = process.cwd();

const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

const requireCjs = createRequire(import.meta.url);

/** `shared/contracts/csp.cjs` — the one place the policy is built (#2391). */
type CspModule = {
  SITE_ORIGIN: string;
  BUNDLED_ORIGIN: string;
  IMAGE_HOSTS: readonly string[];
  buildCsp: (options?: { development?: boolean; origin?: string; siteOrigin?: string }) => string;
  directiveSources: (policy: string, name: string) => string[];
  disallowedSources: (policy: string) => string[];
};

const csp = requireCjs(resolve(ROOT, 'shared/contracts/csp.cjs')) as CspModule;

type ShippedConfig = {
  images: { remotePatterns: Array<{ protocol: string; hostname: string }> };
  headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>>;
};

const loadConfig = () => requireCjs(resolve(ROOT, 'next.config.js')) as ShippedConfig;

/** The `Content-Security-Policy` a request to any route receives. */
async function shippedCsp(): Promise<string> {
  const rules = await loadConfig().headers();
  const header = rules
    .find((rule) => rule.source === '/(.*)')
    ?.headers.find((entry) => entry.key === 'Content-Security-Policy');
  if (!header) throw new Error('next.config.js ships no Content-Security-Policy');
  return header.value;
}

/** CSP's host-source match, for the two shapes the policy ships. */
function covers(source: string, url: string): boolean {
  const allowed = new URL(source);
  const wanted = new URL(url);
  if (allowed.protocol !== wanted.protocol) return false;
  if (!allowed.hostname.startsWith('*.')) return allowed.hostname === wanted.hostname;
  const suffix = allowed.hostname.slice(1);
  return wanted.hostname.endsWith(suffix) && wanted.hostname.length > suffix.length;
}

describe('security configuration', () => {
  it('next.config.js ships the required security headers', () => {
    const config = read('next.config.js');
    const required = [
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Strict-Transport-Security',
      'Content-Security-Policy',
      'X-Permitted-Cross-Domain-Policies',
      'Permissions-Policy',
    ];
    for (const header of required) {
      expect(config, `missing header ${header}`).toContain(header);
    }
  });

  it('CSP is restrictive (default-src self, no wildcard frame-ancestors)', async () => {
    const policy = await shippedCsp();
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toContain('upgrade-insecure-requests');
  });

  it('allows exactly the audio host for offline downloads, and blob: for local playback', async () => {
    // ADR-0081: a downloaded surah is fetched from audio.royaraqamia.com by the
    // page itself and played from a blob: URL. Widening either beyond this —
    // `connect-src https:` or another host — is a different decision.
    const policy = await shippedCsp();
    expect(csp.directiveSources(policy, 'connect-src')).toContain('https://audio.royaraqamia.com');
    const media = csp.directiveSources(policy, 'media-src');
    expect(media).toContain('https://audio.royaraqamia.com');
    expect(media).toContain('blob:');
  });

  it('lets the reader fetch a file the page already holds, and no new host', async () => {
    // ADR-0252: the reader fetches the URL it is given. A staged attachment is
    // a `blob:` URL and a generated export a `data:` URL, and neither matches
    // `'self'`, so `connect-src` refused both and every staged PDF, staged text
    // file and generated export painted the reader's "unreadable" message. The
    // two tokens are scheme sources for content already in the page — a host
    // joining `connect-src` is still a decision of its own (ADR-0081).
    const connect = csp.directiveSources(await shippedCsp(), 'connect-src');
    expect(connect).toContain('blob:');
    expect(connect).toContain('data:');
  });

  it('names a keyword or a full origin in every directive, never a bare scheme', async () => {
    // #2391: `connect-src` carried `wss:` and `ws:`, and `img-src` a bare
    // `https:`. A bare scheme is an allowlist naming every host on it, so a
    // script injected into a document could reach any server at all — and this
    // suite stayed green, because it only looked for host *members*.
    for (const policy of [
      csp.buildCsp(),
      csp.buildCsp({ development: true }),
      await shippedCsp(),
    ]) {
      expect(csp.disallowedSources(policy), policy).toEqual([]);
    }

    // The exact string the policy shipped before this test existed.
    expect(csp.disallowedSources("connect-src 'self' wss: ws:; img-src https:")).toEqual([
      'connect-src wss:',
      'connect-src ws:',
      'img-src https:',
    ]);
  });

  it('ships the policy the origin list builds, and drops the dead api host', async () => {
    // A template string edited by hand is what let the two lists drift; the
    // header is generated, so a host is added in one place and the shape above
    // still holds. `api.royaraqamia.com` is a decommissioned Vercel deployment
    // no caller uses (ADR-0174, ADR-0221).
    const policy = await shippedCsp();
    expect(policy).toBe(csp.buildCsp({ development: false }));
    expect(policy).not.toContain('api.royaraqamia.com');
    expect(read('next.config.js')).not.toContain('api.royaraqamia.com');
  });

  it('derives the bundle policy from the two origins, not a copied site template', () => {
    // #2508, ADR-0281: the bundle is served from https://localhost while its
    // reads address the live site. A copied site policy says 'self' and would
    // refuse every API call, so this policy names both origins in the
    // directives that leave the document, while the site's own header stays
    // the canonical one.
    const site = csp.buildCsp({ development: false });
    const bundle = csp.buildCsp({
      development: false,
      origin: csp.BUNDLED_ORIGIN,
      siteOrigin: csp.SITE_ORIGIN ?? 'https://royaraqamia.com',
    });
    expect(bundle).not.toBe(site);
    expect(csp.disallowedSources(bundle)).toEqual([]);
    for (const origin of [csp.BUNDLED_ORIGIN, 'https://royaraqamia.com']) {
      expect(csp.directiveSources(bundle, 'connect-src')).toContain(origin);
    }
    expect(csp.directiveSources(site, 'connect-src')).not.toContain(csp.BUNDLED_ORIGIN);
    expect(csp.directiveSources(bundle, 'img-src')).toContain('https://royaraqamia.com');
    expect(csp.directiveSources(bundle, 'media-src')).toContain('https://royaraqamia.com');
    expect(csp.directiveSources(bundle, 'form-action')).toContain('https://royaraqamia.com');
  });

  it('names exactly the image hosts images.remotePatterns fetches', async () => {
    // One list, two readers: a CSP source and a `remotePattern` name the same
    // host, and the old policy named every https host because they were two
    // hand-kept lists that had drifted apart.
    const declared = loadConfig()
      .images.remotePatterns.map((pattern) => pattern.hostname)
      .sort();
    const named = csp
      .directiveSources(await shippedCsp(), 'img-src')
      .filter((source) => source.startsWith('https://'))
      .map((source) => new URL(source).hostname)
      .sort();
    expect(named).toEqual(declared);
  });

  it('covers the Realtime socket and refuses every other wss host', async () => {
    // ADR-0169: the tab opens `wss://<project>.supabase.co/realtime/v1` from
    // `NEXT_PUBLIC_SUPABASE_URL` (`frontend/transport/supabase/client.ts`). The
    // wildcard is that project, not a scheme: any other host is refused.
    const socketSources = csp
      .directiveSources(await shippedCsp(), 'connect-src')
      .filter((source) => source.startsWith('wss://') || source.startsWith('ws://'));
    expect(socketSources).toEqual(['wss://*.supabase.co']);
    expect(
      socketSources.some((source) => covers(source, 'wss://ievboaylytxgtijconak.supabase.co'))
    ).toBe(true);
    expect(socketSources.some((source) => covers(source, 'wss://realtime.attacker.example'))).toBe(
      false
    );
  });

  it('lets our own origin use the microphone, and no other origin', () => {
    // ADR-0127: a chat voice note is `getUserMedia({ audio: true })`, and the
    // empty allowlist this header shipped with (`microphone=()`) refused it in
    // every browser — including the shell's WebView, which reads the same header.
    // `self`, never `*`, is the same posture the camera already has (ADR-0035).
    const config = read('next.config.js');
    expect(config).toMatch(/value: 'camera=\(self\), microphone=\(self\),/);
    // The value itself, not a comment about it: an empty or wildcard allowlist
    // is the regression this test exists for.
    expect(config).not.toMatch(/value: '[^']*microphone=\(\)/);
    expect(config).not.toMatch(/value: '[^']*microphone=\*/);
  });

  it('does not allow CORS wildcard with credentials', () => {
    const config = read('next.config.js');
    expect(config).not.toContain('Access-Control-Allow-Origin');
  });

  it('derives the bundled CORS allowlist once, in the proxy transport', () => {
    // #2508: the route that used to carry its own allowlist now rides the
    // proxy's derivation (`backend/transport/cors.ts`), so every API answer
    // names the same origin with the same headers.
    const route = read('app/api/app-perf/route.ts');
    expect(route).not.toContain('Access-Control-Allow-Origin');
    expect(route).not.toContain('OPTIONS');
  });

  it('never lets a shared cache hold the personal feed', () => {
    // ADR-0175: `/community/following` renders the member's own rows (#2045),
    // and a rule for `/community/:path*` used to match the feed with
    // `public, s-maxage=300`. That is invisible while nothing caches HTML at the
    // edge and a cross-member leak the moment something does, so both halves
    // are asserted: the page stays dynamic, and the header says private. The
    // hub at `/community` is the cached, canonical document and stays out of
    // this rule.
    const config = read('next.config.js');
    const page = read('app/community/following/page.tsx');
    const hub = read('app/community/page.tsx');
    expect(page).toContain("export const dynamic = 'force-dynamic'");
    expect(hub).toContain('export const revalidate = 300');
    expect(hub).toContain("canonical: '/community'");
    expect(config).toMatch(
      /source: '\/community\/following',\s*headers: \[\{ key: 'Cache-Control', value: 'private, no-store' \}\]/
    );
    expect(config, 'a broad /community rule matches the feed itself').not.toContain(
      "source: '/community/:path*'"
    );
  });

  it('publishes a machine-readable security.txt (RFC 9116)', () => {
    const securityTxt = read('public/.well-known/security.txt');
    expect(securityTxt).toMatch(/^Contact: mailto:/m);
    expect(securityTxt).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T/m);
    expect(securityTxt).toMatch(/^Canonical: https:/m);
    expect(securityTxt).toMatch(/^Policy: https:/m);
  });

  it('exposes a public PGP key file for encrypted reports', () => {
    expect(() => read('public/.well-known/security.txt.pgp')).not.toThrow();
  });

  it('gitignores env files and secret-bearing extensions', () => {
    const gitignore = read('.gitignore');
    expect(gitignore).toContain('.env*');
    expect(gitignore).toContain('*.pem');
  });

  it('keeps the Firebase client config in the tree (ADR-0050)', () => {
    // It carries an Android API key that every APK already ships, and the APK is public, so
    // ignoring it protected nothing — it only produced builds with no Firebase app, where
    // the push plugin's `register()` is fatal (the notification bell closed the app).
    // Re-ignoring it re-arms exactly that.
    expect(read('.gitignore')).not.toContain('google-services.json');
    expect(() => read('android/app/google-services.json')).not.toThrow();
  });

  it('example.env contains placeholder values only (no real secrets)', () => {
    const env = read('example.env');
    const secretShapedValues = [
      /sk_live_/i,
      /(sg_|re_|key-|xoxb-|ghp_|github_pat_)/i,
      /eyJ[a-zA-Z0-9_-]{10,}/, // JWT
      /sb_secret_/i,
      /\bservice_role\s*[:=]/i,
    ];
    for (const pattern of secretShapedValues) {
      expect(env, `example.env appears to contain a real secret matching ${pattern}`).not.toMatch(
        pattern
      );
    }
    expect(env).toContain('SUPABASE_SERVICE_ROLE_KEY=');
  });

  it('typescript.ignoreBuildErrors is only tolerated with a documented compensating control', () => {
    const config = read('next.config.js');
    const policy = read('SECURITY.md');
    if (config.includes('ignoreBuildErrors: true')) {
      expect(policy).toContain('Known limitation: TypeScript 7 native preview');
      expect(policy).toMatch(/`tsc --noEmit`/);
    }
  });

  it('ships no Vercel beacons from the root layout', () => {
    // ADR-0174 moved the origin to Render, where the beacon endpoints 404 and
    // the CSP never allowed Vercel's ingest host — so both were two failed
    // requests and two console errors per page, for no data (#1498). A target
    // that can report them again adds the imports, the packages and the CSP
    // host together; this test is what makes that a decision, not a re-add.
    const layout = read('app/layout.tsx');
    const pkg = read('package.json');
    expect(layout).not.toMatch(/@vercel\/(analytics|speed-insights)/);
    expect(layout).not.toContain('/_vercel/');
    expect(pkg).not.toMatch(/"@vercel\/(analytics|speed-insights)"/);
  });
});
