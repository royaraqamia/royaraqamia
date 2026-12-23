import { describe, expect, it, vi } from 'vitest';

import { AppPerfLaunchReportSchema } from '@/shared/contracts/app-perf';
import type { CacheFacts, DiagnosticsSnapshot, LaunchFacts } from '../snapshot';
import {
  buildLaunchReport,
  migrationText,
  publishReport,
  reportText,
  shareReport,
} from '../report';

const launch: LaunchFacts = {
  workerStart: 0,
  ledByWorker: false,
  localOrigin: true,
  cold: true,
  transferSize: 28_400,
  documentMs: 640,
  commitMs: 2_600,
  loadMs: 3_100,
  paintedMs: 4_100,
  marks: [{ name: 'roya:boot', atMs: 0 }],
};

const cache: CacheFacts = {
  paints: { bootstrap: 0, memory: 0, snapshot: 1, durable: 0, network: 0 },
  misses: 0,
  last: { tier: 'snapshot', ageMs: 1_500 },
  durable: { count: 3, bytes: 4_096 },
};

const snapshot: DiagnosticsSnapshot = {
  collectedAt: 1_000,
  launch,
  cache,
  outbox: { total: 2, stores: [{ name: 'habitflow__guest', count: 2 }] },
  routes: [
    { pattern: '/', draws: '/', state: 'painted', at: 900 },
    { pattern: '/news', draws: '/news', state: null, at: null },
  ],
  navigationOrigins: ['https://localhost', 'https://royaraqamia.com', 'https://localhost'],
  bundle: { version: '1.149.4-abc1234', source: 'installed', pending: null },
  migration: {
    phase: 'done',
    identities: 2,
    records: 7,
    bytes: 800,
    confirmed: 2,
    completedAt: 1_800_000,
    error: null,
  },
  readCachePurge: {
    status: 'done',
    attempts: 1,
    error: null,
    completedAt: 1_800_000,
  },
  session: {
    events: [
      {
        at: 1_000,
        operation: 'restore',
        caller: 'bridge',
        result: 'refreshed',
        source: 'network',
        network: true,
        durationMs: 42,
        powerSave: true,
        liveDocumentOwner: false,
        detail: null,
      },
    ],
  },
};

describe('buildLaunchReport', () => {
  it('builds a record the beacon contract accepts', () => {
    const report = buildLaunchReport(launch, cache);
    expect(report).not.toBeNull();
    expect(AppPerfLaunchReportSchema.safeParse(report).success).toBe(true);
    expect(report).toMatchObject({
      kind: 'launch',
      platform: 'shell',
      cold: true,
      shellMs: 2_600,
      contentMs: 4_100,
      workerStart: 0,
      localOrigin: true,
      cache: { hit: true, ageMs: 1_500, entries: 3, bytes: 4_096 },
    });
  });

  it('reports the document paint, never earlier than the commit', () => {
    const report = buildLaunchReport({ ...launch, paintedMs: 100 }, cache);
    expect(report?.contentMs).toBe(report?.shellMs);
  });

  it('omits the cache object when no read painted, rather than reporting a zero', () => {
    const report = buildLaunchReport(launch, { ...cache, last: null });
    expect(report).not.toBeNull();
    expect(report).not.toHaveProperty('cache');
    expect(AppPerfLaunchReportSchema.safeParse(report).success).toBe(true);
  });

  it('omits the durable numbers when the store could not be read', () => {
    const report = buildLaunchReport(launch, { ...cache, durable: null });
    expect(report?.cache).toEqual({ hit: true, ageMs: 1_500 });
  });

  it('reports a network paint as a miss, not a hit', () => {
    const report = buildLaunchReport(launch, {
      ...cache,
      last: { tier: 'network', ageMs: 0 },
    });
    expect(report?.cache?.hit).toBe(false);
  });

  it('refuses a launch with no measured span', () => {
    expect(buildLaunchReport({ ...launch, commitMs: 0, paintedMs: 0 }, cache)).toBeNull();
  });

  it('labels a document outside the bundle as web', () => {
    const report = buildLaunchReport({ ...launch, localOrigin: false }, cache);
    expect(report?.platform).toBe('web');
    expect(report?.localOrigin).toBe(false);
  });
});

describe('publishReport', () => {
  it('posts the contract record to the site beacon without credentials', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    const report = buildLaunchReport(launch, cache);
    expect(report).not.toBeNull();
    if (report === null) return;

    await expect(
      publishReport(report, { fetchImpl, siteOrigin: 'https://site.test' })
    ).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://site.test/api/app-perf');
    expect(init.credentials).toBe('omit');
    expect(AppPerfLaunchReportSchema.safeParse(JSON.parse(String(init.body))).success).toBe(true);
  });

  it('treats a refused or failed post as no evidence, not as a throw', async () => {
    const refused = vi.fn(async () => new Response('{}', { status: 429 }));
    expect(
      await publishReport(buildLaunchReport(launch, cache)!, {
        fetchImpl: refused,
        siteOrigin: 'https://site.test',
      })
    ).toBe(false);

    const offline = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(
      await publishReport(buildLaunchReport(launch, cache)!, {
        fetchImpl: offline,
        siteOrigin: 'https://site.test',
      })
    ).toBe(false);
  });
});

describe('shareReport', () => {
  it('posts before it shares, so a dismissed sheet keeps the row', async () => {
    const calls: string[] = [];
    const outcome = await shareReport(snapshot, {
      fetchImpl: async () => {
        calls.push('post');
        return new Response('{}', { status: 200 });
      },
      share: async () => {
        calls.push('share');
        return true;
      },
      siteOrigin: 'https://site.test',
    });

    expect(outcome).toBe('shared');
    expect(calls).toEqual(['post', 'share']);
  });

  it('falls back to the clipboard when the share sheet is dismissed', async () => {
    const outcome = await shareReport(snapshot, {
      fetchImpl: async () => new Response('{}', { status: 200 }),
      share: async () => false,
      copy: async () => true,
      siteOrigin: 'https://site.test',
    });
    expect(outcome).toBe('copied');
  });

  it('says it failed only when neither the row nor the text went anywhere', async () => {
    const outcome = await shareReport(snapshot, {
      fetchImpl: async () => {
        throw new Error('offline');
      },
      share: async () => false,
      copy: async () => false,
      siteOrigin: 'https://site.test',
    });
    expect(outcome).toBe('failed');
  });
});

describe('reportText', () => {
  it('carries the route list and the outbox the beacon does not store', () => {
    const text = reportText(snapshot);
    expect(text).toContain('/news: لم تُفتح بعد');
    expect(text).toContain('habitflow__guest: 2');
    expect(text).toContain('بدأ عامل الخدمة: 0');
  });

  it('names the bundle source without putting bundle versions in the report (#2511)', () => {
    const text = reportText(snapshot);
    expect(text).toContain('مصدر الحزمة: مثبتة على الجهاز');
    expect(text).not.toContain('1.149.4-abc1234');
    const pending = reportText({
      ...snapshot,
      bundle: { version: '1.149.4-abc1234', source: 'installed', pending: '1.150.0-def5678' },
    });
    expect(pending).not.toContain('1.150.0-def5678');
    expect(pending).not.toContain('الحزمة المنتظرة');
  });

  it('names the origin migration and its counts on the device report (#2514)', () => {
    expect(reportText(snapshot)).toContain('نقل بيانات الجهاز: تم النَّقل · 2 نسخة · 7 سجل');
    expect(reportText(snapshot)).not.toContain('— null');
    expect(migrationText(snapshot.migration)).toBe('تم النَّقل · 2 نسخة · 7 سجل');
    expect(migrationText({ ...snapshot.migration, phase: 'awaiting-restore' })).toBe(
      'بانتظار استعادة بيانات الجهاز · 2 نسخة · 7 سجل'
    );
    expect(
      migrationText({
        ...snapshot.migration,
        phase: 'awaiting-cleanup',
        error: 'نسخة غير مُثبَتة',
      })
    ).toContain('نسخة غير مُثبَتة');
  });

  it('names the origin of each navigation on the device report (#2508)', () => {
    const text = reportText(snapshot);
    expect(text).toContain('أصول التنقلات:');
    expect(text).toContain('- https://localhost');
    expect(text).toContain('- https://royaraqamia.com');
    // The stored beacon row stays aggregate: no origin string in the payload.
    const report = buildLaunchReport(launch, cache);
    expect(JSON.stringify(report)).not.toContain('royaraqamia.com');
    expect(JSON.stringify(report)).not.toContain('localhost');
  });

  it('carries the session coordinator trail on the device report', () => {
    const text = reportText(snapshot);
    expect(text).toContain('الجلسة:');
    expect(text).toContain('restore/bridge: refreshed · network · شبكة · موفر الطاقة · 42 م.ث');
    const empty = reportText({ ...snapshot, session: { events: [] } });
    expect(empty).toContain('- لا سجلات بعد');
  });
});
