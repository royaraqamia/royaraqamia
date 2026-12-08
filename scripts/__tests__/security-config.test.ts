import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, it, expect } from 'vitest';

const ROOT = process.cwd();

const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');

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

  it('CSP is restrictive (default-src self, no wildcard frame-ancestors)', () => {
    const config = read('next.config.js');
    expect(config).toContain("default-src 'self'");
    expect(config).toContain("frame-ancestors 'self'");
    expect(config).toContain('upgrade-insecure-requests');
  });

  it('allows exactly the audio host for offline downloads, and blob: for local playback', () => {
    // ADR-0081: a downloaded surah is fetched from audio.royaraqamia.com by the
    // page itself and played from a blob: URL. Widening either beyond this —
    // `connect-src https:` or another host — is a different decision.
    const config = read('next.config.js');
    expect(config).toMatch(/connect-src [^;]*https:\/\/audio\.royaraqamia\.com/);
    expect(config).toMatch(/media-src [^;]*https:\/\/audio\.royaraqamia\.com[^;]*blob:/);
  });

  it('lets the reader fetch a file the page already holds, and no new host', () => {
    // ADR-0252: the reader fetches the URL it is given. A staged attachment is
    // a `blob:` URL and a generated export a `data:` URL, and neither matches
    // `'self'`, so `connect-src` refused both and every staged PDF, staged text
    // file and generated export painted the reader's "unreadable" message. The
    // two tokens are scheme sources for content already in the page — a host
    // joining `connect-src` is still a decision of its own (ADR-0081).
    const config = read('next.config.js');
    expect(config).toMatch(/connect-src [^;]*\bblob:/);
    expect(config).toMatch(/connect-src [^;]*\bdata:/);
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
