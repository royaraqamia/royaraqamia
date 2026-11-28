import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CADDY_FILE,
  RANGES_FILE,
  UFW_FILE,
  check,
  familyOf,
  fetchedOnOf,
  isCidr,
  parseRanges,
  renderCaddy,
  renderUfw,
} from '../refresh-ingress.mjs';

/**
 * The ingress rule (ADR-0231, issue #1986).
 *
 * The origin answered direct connections, so `cf-connecting-ip` -- and with it
 * every per-visitor ceiling and the anonymous allowance subject -- was a header
 * the client wrote. The fix is a deploy artifact, and prose about a deploy
 * artifact is not a gate: these cases re-render both halves of the rule from the
 * committed range snapshot, parse the CA certificate, and read the mounts and
 * the runbook, so a commit that drops a range, the abort, or the client-auth
 * requirement fails here instead of reopening the box.
 */
const ROOT = process.cwd();
const read = (file) => readFileSync(resolve(ROOT, file), 'utf8');

describe('the Cloudflare range snapshot', () => {
  it('comes from Cloudflare and covers both families', () => {
    const snapshot = read(RANGES_FILE);
    expect(snapshot).toContain('https://www.cloudflare.com/ips-v4');
    expect(snapshot).toContain('https://www.cloudflare.com/ips-v6');
    expect(fetchedOnOf(snapshot)).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const ranges = parseRanges(snapshot);
    expect(ranges.filter((cidr) => familyOf(cidr) === 4).length).toBeGreaterThanOrEqual(10);
    expect(ranges.filter((cidr) => familyOf(cidr) === 6).length).toBeGreaterThanOrEqual(4);
    // The two ranges that carry most of the traffic: a truncated list that
    // happens to keep ten entries still fails.
    expect(ranges).toContain('104.16.0.0/13');
    expect(ranges).toContain('2606:4700::/32');
    for (const cidr of ranges) expect(isCidr(cidr), cidr).toBe(true);
  });

  it('is the only source of the two rules, so a hand edit is drift', () => {
    expect(check()).toEqual([]);
  });
});

describe('the range parser', () => {
  it('refuses what the kernel would refuse, not merely a bad character', () => {
    // A pattern of our own accepted every line here: `:::` matches a character
    // class, a five-hex-digit group does too, and the prefix bound was only
    // checked for one family.
    for (const line of [
      '',
      '/24',
      '1.2.3.4',
      '1.2.3.4/',
      '1.2.3.256/24',
      '1.2.3.4/33',
      ' 1.2.3.4/24',
      '1.2.3.4/24 # edge',
      ':::/64',
      '12345::/64',
      '2606:4700::/129',
    ]) {
      expect(isCidr(line), JSON.stringify(line)).toBe(false);
    }
  });

  it('accepts a real range at each bound', () => {
    for (const line of ['0.0.0.0/0', '255.255.255.255/32', '::/0', '::1/128', '2606:4700::/32']) {
      expect(isCidr(line), line).toBe(true);
    }
  });

  it('stops the refresh at the first line that is not a range', () => {
    expect(() => parseRanges('104.16.0.0/13\n104.16.0.300/13')).toThrow(
      /not a CIDR: 104\.16\.0\.300\/13/
    );
  });
});

describe('the Caddy half of the rule', () => {
  it('aborts every peer outside the snapshot, before the app is proxied', () => {
    const ranges = parseRanges(read(RANGES_FILE));
    const caddy = read(CADDY_FILE);
    expect(caddy).toBe(renderCaddy(ranges));

    const matcher = /^\tnot remote_ip (.+)$/m.exec(caddy);
    expect(matcher, 'the remote_ip matcher is gone').not.toBeNull();
    const listed = matcher[1].trim().split(/\s+/);
    // Every range, not merely the matcher's presence: dropping one is the
    // regression this file exists for.
    expect(listed).toEqual(ranges);
    expect(caddy).toMatch(/^abort @notcloudflare$/m);
    // A renewal over port 80 must survive the abort.
    expect(caddy).toContain('not path /.well-known/acme-challenge/*');
  });

  it('is imported, and the peer is authenticated, not merely range-limited', () => {
    const caddyfile = read('deploy/vps/Caddyfile');
    expect(caddyfile).toContain('import cloudflare.caddy');
    expect(caddyfile).toMatch(/client_auth\s*\{[^}]*mode require_and_verify/);
    expect(caddyfile).toContain('trust_pool file /etc/caddy/cloudflare-origin-pull-ca.pem');
    // A TLS-ALPN validation arrives from the CA's ranges with no client
    // certificate, so it must never be a renewal path.
    expect(caddyfile).toContain('issuer acme {');
    expect(caddyfile).toContain('disable_tlsalpn_challenge');
    // The rollback mode verifies when a certificate is given; committed, it is
    // the hole this change closed.
    expect(caddyfile).not.toContain('verify_if_given');
  });

  it('is mounted into the Caddy container with its CA', () => {
    const compose = read('deploy/vps/compose.yaml');
    expect(compose).toContain('./cloudflare.caddy:/etc/caddy/cloudflare.caddy:ro');
    expect(compose).toContain(
      './cloudflare-origin-pull-ca.pem:/etc/caddy/cloudflare-origin-pull-ca.pem:ro'
    );
  });
});

describe('the firewall half of the rule', () => {
  it('admits 443 from the same ranges and drops the world-open rule', () => {
    const ranges = parseRanges(read(RANGES_FILE));
    const script = read(UFW_FILE);
    expect(script).toBe(renderUfw(ranges));
    for (const cidr of ranges) expect(script).toContain(cidr);
    expect(script).toContain('to any port 443');
    expect(script).toContain('ufw --force delete allow 443/tcp');
  });
});

describe('the certificate the peer must present', () => {
  it("is Cloudflare's public Authenticated Origin Pulls CA", () => {
    const certificate = new X509Certificate(read('deploy/vps/cloudflare-origin-pull-ca.pem'));
    expect(certificate.subject).toContain('CN=origin-pull.cloudflare.net');
    expect(certificate.subject).toContain('CloudFlare');
    expect(certificate.ca).toBe(true);
    // Cloudflare rotates this certificate; a lapsed one takes the site offline,
    // so expiry is a failing test rather than a surprise.
    expect(Date.parse(certificate.validTo)).toBeGreaterThan(Date.now());
    expect(certificate.fingerprint256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it('is committed although `*.pem` is ignored', () => {
    const gitignore = read('.gitignore');
    expect(gitignore).toContain('!deploy/vps/cloudflare-origin-pull-ca.pem');
    // `git check-ignore` exits 1 when the file is not ignored.
    expect(() =>
      execFileSync('git', ['check-ignore', '-q', 'deploy/vps/cloudflare-origin-pull-ca.pem'], {
        cwd: ROOT,
        stdio: 'ignore',
      })
    ).toThrow();
  });
});

describe('the rule is discoverable and rebuildable', () => {
  it('is in the rebuild steps and the ingress runbook', () => {
    const runbook = read('docs/agents/vps-deploy.md');
    expect(runbook).toContain('cloudflare-ufw.sh');
    expect(runbook).toContain('npm run ingress:refresh');
    expect(runbook).toContain('Authenticated Origin Pulls');
    expect(runbook).toContain('Port 80 stays open');
  });

  it('is why the trusted header is trusted', () => {
    const transport = read('backend/transport/http.ts');
    expect(transport).toContain('deploy/vps/cloudflare.caddy');
    expect(transport).toContain('ADR-0231');
    expect(transport).toContain('Authenticated Origin Pulls');
  });
});
