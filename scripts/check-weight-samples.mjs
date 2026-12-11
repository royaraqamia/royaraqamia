#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { resolveWeightRoutes } from './perf-baseline.mjs';

/**
 * The weight matrix's promise, checked against a document server (#2356).
 *
 * `perf/surfaces.json` names a concrete path for every dynamic pattern, and the
 * live audit prices exactly those paths. A sample that does not answer 200 is
 * therefore a surface nobody can price: the audit reports it as an unpriced
 * failure, and a reader of the drift issue sees it beside the routes that are
 * genuinely over budget. This check turns that into a contract in two places:
 *
 * - in pull requests, against the server `perf-runtime-ci.mjs` starts from the
 *   branch's own build, so a sample is proved before it is deployed;
 * - in the daily audit, against the deployed origin, so a page that starts
 *   answering 404 is named before the weight report prices it.
 *
 * A 4xx is a definite answer and fails at once. A timeout, a dropped
 * connection, a 429 or a 5xx is transient and retried with a short backoff, the
 * same rule the live weight fetcher applies, so a flaky edge does not turn a
 * green branch red.
 *
 * ```bash
 * node scripts/check-weight-samples.mjs                       # the deployed origin
 * node scripts/check-weight-samples.mjs --origin http://127.0.0.1:3100
 * node scripts/check-weight-samples.mjs --json
 * ```
 */

const DEFAULT_ORIGIN = process.env.PERF_ORIGIN ?? 'https://royaraqamia.com';
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_ATTEMPTS = 3;
const RETRY_BASE_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every concrete path the gates price, in matrix order, without duplicates. */
export function weightSamplePaths(matrix) {
  const { routes, errors } = resolveWeightRoutes(matrix);
  if (errors.length > 0) {
    throw new Error(
      `${errors.length} surface route(s) have no weight sample: ${errors.join('; ')}`
    );
  }
  return routes.map(({ route, surface, pattern }) => ({ path: route, surface, pattern }));
}

async function statusOf(url, { fetchImpl, timeoutMs }) {
  const response = await fetchImpl(url, {
    redirect: 'follow',
    headers: { 'user-agent': 'royaraqamia-perf/1' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  // Drain the body so the socket is released; the bytes are not the question.
  await response.arrayBuffer().catch(() => undefined);
  return response.status;
}

/**
 * Request every sample and report the ones that are not a 200.
 *
 * The whole result is returned rather than thrown so a caller can render every
 * failing path in one run; `failures` empty is the pass.
 */
export async function checkWeightSamples({
  matrix,
  origin = DEFAULT_ORIGIN,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  attempts = DEFAULT_ATTEMPTS,
} = {}) {
  const samples = weightSamplePaths(matrix);
  const failures = [];

  await Promise.all(
    samples.map(async ({ path, surface, pattern }) => {
      const url = new URL(path, origin).href;
      let lastError;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        if (attempt > 1) await sleep(RETRY_BASE_MS * 2 ** (attempt - 2));
        try {
          const status = await statusOf(url, { fetchImpl, timeoutMs });
          if (status === 200) return;
          lastError = new Error(`${status} for ${url}`);
          if (status !== 429 && status < 500) break;
        } catch (error) {
          lastError = error;
        }
      }
      failures.push({
        path,
        surface,
        pattern,
        message: lastError?.message ?? 'no answer',
      });
    })
  );

  failures.sort((a, b) => a.path.localeCompare(b.path));
  return { origin, checked: samples.length, failures };
}

function parseArgs(argv) {
  const args = {
    origin: DEFAULT_ORIGIN,
    surfacesPath: 'perf/surfaces.json',
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    switch (flag) {
      case '--origin':
        args.origin = String(value ?? '');
        i += 1;
        break;
      case '--surfaces':
        args.surfacesPath = String(value ?? '');
        i += 1;
        break;
      case '--json':
        args.json = true;
        break;
      default:
        break;
    }
  }
  return args;
}

function readMatrix(path) {
  if (!existsSync(path)) throw new Error(`Could not read ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Could not parse ${path}: ${error.message}`);
  }
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  try {
    const matrix = readMatrix(args.surfacesPath);
    const report = await checkWeightSamples({ matrix, origin: args.origin });
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else if (report.failures.length === 0) {
      console.log(`✓ ${report.checked} weight sample(s) answered 200 on ${report.origin}`);
    } else {
      for (const failure of report.failures) {
        console.log(`  ${failure.path.padEnd(48)} NOT 200: ${failure.message}`);
      }
      console.log(
        `\n${report.failures.length} of ${report.checked} weight sample(s) are not a document the origin serves. ` +
          'Give the pattern a sample that answers 200 (perf/surfaces.json), then re-run.'
      );
      process.exitCode = 1;
    }
    if (args.json && report.failures.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`check-weight-samples: ${error.message}`);
    process.exitCode = 1;
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) main();
