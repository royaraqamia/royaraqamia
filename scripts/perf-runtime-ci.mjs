import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Runs the post-paint script weight gate against this build, not the deployed
 * origin. The origin is shared by every branch, so pricing a pull request from
 * it fails work that did not touch the route (#2071, #2156). `npm run build`
 * has already produced `.next` before this runner starts, so every chunk the
 * browser fetches belongs to the commit under test.
 *
 * The deployed origin is still measured, once a day, by
 * `.github/workflows/perf-weight-audit.yml`; that measurement files an alert
 * issue instead of gating a pull request.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PERF_RUNTIME_PORT ?? 3100);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const DEADLINE_MS = 90_000;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function stopServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    server.kill('SIGTERM');
  }
}

async function waitForServer(server) {
  const deadline = Date.now() + DEADLINE_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`next start exited before ${ORIGIN} was ready (${server.exitCode})`);
    }
    try {
      const response = await fetch(ORIGIN, { signal: AbortSignal.timeout(2000) });
      if (response.status < 500) return;
    } catch {
      // Not listening yet; the loop retries until the deadline.
    }
    await sleep(1000);
  }
  throw new Error(`Timed out after ${DEADLINE_MS / 1000}s waiting for ${ORIGIN}`);
}

async function main() {
  const server = spawn(
    process.execPath,
    [join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(PORT)],
    { cwd: ROOT, stdio: 'inherit', detached: process.platform !== 'win32' }
  );
  try {
    await waitForServer(server);
    const gate = spawnSync(
      process.execPath,
      [join(ROOT, 'scripts', 'perf-runtime-weight.mjs'), '--check', '--origin', ORIGIN],
      { cwd: ROOT, stdio: 'inherit' }
    );
    if (gate.error) throw gate.error;
    process.exitCode = gate.status ?? 1;
  } catch (error) {
    console.error(`perf-runtime-ci: ${error.message}`);
    process.exitCode = 1;
  } finally {
    stopServer(server);
  }
}

await main();
