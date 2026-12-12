import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `deploy.sh` is the only code on the box that may replace the container
 * serving traffic, and the 2026-12-12 outage is what it costs when that happens
 * before anything has run (#2415, #2426): the new image must answer
 * `/manifest.json` as a candidate beside the live one, and a swap that still
 * fails must put the previous digest back (ADR-0272).
 *
 * The script is exercised with a fake `docker` that also records every call, so
 * the invariant is the order of the calls, not the implementation. bash keeps it
 * local; Windows skips the file and CI (ubuntu-latest) is the gate.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(ROOT, 'deploy', 'vps', 'deploy.sh');
const COMPOSE = join(ROOT, 'deploy', 'vps', 'compose.yaml');

const FAKE_DOCKER = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "pull "*) exit 0 ;;
  "image inspect")
    case "\${@: -1}" in
      *:latest) echo "ghcr.io/royaraqamia/royaraqamia@sha256:newdigest" ;;
      sha256:liveid) echo "ghcr.io/royaraqamia/royaraqamia@sha256:olddigest" ;;
      *) exit 1 ;;
    esac ;;
  "inspect --format")
    case "$3" in
      *Image*) echo "sha256:liveid" ;;
      *) echo "\${FAKE_RUNNING:-true}" ;;
    esac ;;
  "run "*|"run") exit 0 ;;
  "rm "*) exit 0 ;;
  "logs "*) echo "candidate logs" >&2 ;;
  "exec "*) if [ "$2" = "royaraqamia-candidate" ]; then exit "\${FAKE_CANDIDATE_PROBE:-0}"; else exit "\${FAKE_APP_PROBE:-0}"; fi ;;
  "compose "*)
    case "$2" in exec) exit "\${FAKE_APP_PROBE:-0}" ;; up) exit 0 ;; esac ;;
esac
exit 0
`;

const sandboxes = [];

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-candidate-'));
  sandboxes.push(dir);
  copyFileSync(SCRIPT, join(dir, 'deploy.sh'));
  copyFileSync(COMPOSE, join(dir, 'compose.yaml'));
  writeFileSync(join(dir, '.env'), 'NEXT_PUBLIC_WHATSAPP_PHONE=0\n');
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'docker'), FAKE_DOCKER);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
  // The script's waits are clock-bound; the test's are not.
  writeFileSync(join(dir, 'bin', 'sleep'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(dir, 'bin', 'sleep'), 0o755);
  return dir;
}

function deploy(dir, env) {
  const log = join(dir, 'docker.log');
  const result = spawnSync('bash', ['deploy.sh'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_LOG: log, ...env },
  });
  return {
    status: result.status,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    compose: readFileSync(join(dir, 'compose.yaml'), 'utf8'),
    previous: existsSync(join(dir, 'compose.yaml.previous'))
      ? readFileSync(join(dir, 'compose.yaml.previous'), 'utf8')
      : null,
  };
}

afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('the deploy proves the candidate first', () => {
  it('boots the candidate before the stack is recreated, then pins its digest', () => {
    const { status, calls, compose, previous } = deploy(sandbox(), {});

    const candidate = calls.findIndex((call) => call.startsWith('exec royaraqamia-candidate'));
    const swap = calls.findIndex((call) => call.startsWith('compose up'));
    expect(status).toBe(0);
    expect(candidate).toBeGreaterThanOrEqual(0);
    expect(swap).toBeGreaterThan(candidate);
    expect(compose).toContain('royaraqamia@sha256:newdigest');
    expect(previous).toContain('royaraqamia@sha256:olddigest');
  });

  it('leaves the live stack alone when the candidate never answers', () => {
    const { status, calls, compose, previous } = deploy(sandbox(), {
      FAKE_CANDIDATE_PROBE: '1',
      FAKE_RUNNING: 'false',
    });

    expect(status).toBe(1);
    expect(calls.some((call) => call.startsWith('compose up'))).toBe(false);
    expect(compose).toContain('royaraqamia:latest');
    expect(previous).toBeNull();
  });

  it('restores the previous digest when the swap does not come up', () => {
    const { status, compose } = deploy(sandbox(), { FAKE_APP_PROBE: '1' });

    expect(status).toBe(1);
    expect(compose).toContain('royaraqamia@sha256:olddigest');
  });
});
