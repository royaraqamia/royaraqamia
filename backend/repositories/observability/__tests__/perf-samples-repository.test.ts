import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/backend/shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  createPerfSamplesRepository,
  type PerfSample,
} from '@/backend/repositories/observability/perf-samples-repository';
import type { Database } from '@/backend/models/database.types';

/**
 * The column names are the whole risk here: one wrong key is a silent 400 from
 * PostgREST or a row the table's shape check refuses (#1885, ADR-0228).
 */

const SAMPLE: PerfSample = {
  kind: 'launch',
  platform: 'shell',
  cold: true,
  shellMs: 400,
  contentMs: 820,
  paintMs: null,
  lcpMs: null,
  cls: null,
  inpMs: null,
  ttfbMs: null,
  bootMs: 210,
  commitMs: 940,
  loadMs: null,
  chunkMs: 1180,
  storeMs: 1260,
  webViewMs: 620,
  workerStart: 0,
  localOrigin: true,
  cacheHit: true,
  cacheAgeMs: 1500,
  cacheEntries: 3,
  cacheBytes: 4096,
};

function client(insert: ReturnType<typeof vi.fn>) {
  return { from: () => ({ insert }) } as unknown as Parameters<
    typeof createPerfSamplesRepository
  >[0];
}

describe('createPerfSamplesRepository', () => {
  it('inserts one row in the column names the table uses', async () => {
    const insert = vi.fn(() => ({
      abortSignal: () => Promise.resolve({ error: null }),
    }));

    await createPerfSamplesRepository(client(insert)).record(SAMPLE);

    expect(insert).toHaveBeenCalledWith({
      kind: 'launch',
      platform: 'shell',
      cold: true,
      shell_ms: 400,
      content_ms: 820,
      paint_ms: null,
      lcp_ms: null,
      cls: null,
      inp_ms: null,
      ttfb_ms: null,
      phase_boot_ms: 210,
      phase_commit_ms: 940,
      phase_load_ms: null,
      phase_chunk_ms: 1180,
      phase_store_ms: 1260,
      phase_webview_ms: 620,
      worker_start: 0,
      local_origin: true,
      cache_hit: true,
      cache_age_ms: 1500,
      cache_entries: 3,
      cache_bytes: 4096,
    });
  });

  it('crosses the seam as a repository failure when the insert is refused', async () => {
    const insert = vi.fn(() => ({
      abortSignal: () => Promise.resolve({ error: { message: 'permission denied' } }),
    }));

    await expect(createPerfSamplesRepository(client(insert)).record(SAMPLE)).rejects.toMatchObject({
      name: 'RepositoryError',
      operation: 'perfSamples.record',
    });
  });

  it('bounds the write so a stuck database cannot hold the beacon open', async () => {
    let signal: AbortSignal | undefined;
    const insert = vi.fn(() => ({
      abortSignal: (value: AbortSignal) => {
        signal = value;
        return Promise.resolve({ error: null });
      },
    }));

    await createPerfSamplesRepository(client(insert)).record(SAMPLE);

    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

// `Database` is imported so this file participates in the generated-table type
// check: a rename in `database.types.ts` fails here before it fails at runtime.
export type PerfSamplesTableIsTyped = Database['public']['Tables']['perf_samples']['Row'];
