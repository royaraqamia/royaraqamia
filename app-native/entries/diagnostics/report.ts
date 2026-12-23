'use client';

import type { AppPerfLaunchReport } from '@/shared/contracts/app-perf';
import { APP_PERF_LAUNCH_MAX_MS } from '@/shared/contracts/app-perf-limits';
import { BUNDLED_ORIGIN } from '@/shared/contracts/app-native';
import type { DeviceMigrationStatus } from '@/frontend/shared/local-store/migration-bridge';
import type { CacheFacts, DiagnosticsSnapshot, LaunchFacts } from './snapshot';

/**
 * The diagnostics screen's one report (#2503, phase 1).
 *
 * It rides the launch beacon the app already sends (`/api/app-perf`), so the
 * phone's reading arrives in the same `perf_samples` row a launch does and is
 * read back from the box with the Supabase CLI. What travels is the aggregate
 * half — spans, `workerStart`, `localOrigin` and the read cache's numbers. The
 * route list and the outbox names stay on the screen: the beacon's contract
 * promises nothing that names a page, a member or a session (ADR-0284).
 */

export interface ReportDeps {
  fetchImpl?: typeof fetch;
  siteOrigin?: string;
}

/** The `__NATIVE_SITE_ORIGIN__` Vite define, falling back to the live origin. */
export const SITE_ORIGIN =
  typeof __NATIVE_SITE_ORIGIN__ === 'string' && __NATIVE_SITE_ORIGIN__.length > 0
    ? __NATIVE_SITE_ORIGIN__
    : 'https://royaraqamia.com';

function bounded(value: number): number {
  return Math.min(APP_PERF_LAUNCH_MAX_MS, Math.max(0, Math.round(value)));
}

/**
 * The launch record this document would have sent. Null when the spans are not
 * a launch this contract accepts — a document that never committed is a
 * measurement to fix on the screen, not a sample to store.
 */
export function buildLaunchReport(
  launch: LaunchFacts,
  cache: CacheFacts
): AppPerfLaunchReport | null {
  const shellMs = bounded(launch.commitMs);
  const contentMs = Math.max(shellMs, bounded(launch.paintedMs));
  if (shellMs === 0 && contentMs === 0) return null;

  const last = cache.last;
  return {
    version: 1,
    kind: 'launch',
    platform: launch.localOrigin ? 'shell' : 'web',
    cold: launch.cold,
    shellMs,
    contentMs,
    ...(launch.workerStart === null ? {} : { workerStart: launch.workerStart }),
    localOrigin: launch.localOrigin,
    ...(last === null
      ? {}
      : {
          cache: {
            hit: last.tier !== 'network',
            ageMs: Math.max(0, Math.round(last.ageMs)),
            ...(cache.durable === null
              ? {}
              : { entries: cache.durable.count, bytes: cache.durable.bytes }),
          },
        }),
  };
}

/** Posts the report to the site's beacon. The body is the contract's record. */
export async function publishReport(
  report: AppPerfLaunchReport,
  deps: ReportDeps = {}
): Promise<boolean> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const siteOrigin = deps.siteOrigin ?? SITE_ORIGIN;
  try {
    const response = await fetchImpl(`${siteOrigin}/api/app-perf`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** The one line the diagnostics screen and its report share for the migration (#2514). */
export function migrationText(migration: DeviceMigrationStatus): string {
  const detail =
    migration.identities > 0 || migration.records > 0
      ? ` · ${migration.identities} نسخة · ${migration.records} سجل`
      : '';
  const base =
    migration.phase === 'done'
      ? 'تم النَّقل'
      : migration.phase === 'uploading'
        ? 'جاري رفع بيانات الجهاز'
        : migration.phase === 'awaiting-restore'
          ? 'بانتظار استعادة بيانات الجهاز'
          : migration.phase === 'awaiting-cleanup'
            ? 'بانتظار حذف نسخة الأصل القديم'
            : 'لم يلزم نقل بيانات الجهاز';
  const line = `${base}${detail}`;
  return migration.error === null ? line : `${line} — ${migration.error}`;
}

/**
 * The text a share sheet carries: the same numbers the screen shows, in Arabic,
 * with the route list and the outbox depth that the beacon will not store.
 */
export function reportText(snapshot: DiagnosticsSnapshot): string {
  const {
    launch,
    cache,
    outbox,
    routes,
    navigationOrigins,
    bundle,
    migration,
    readCachePurge,
    session,
  } = snapshot;
  const bundleSource =
    bundle.source === 'installed'
      ? 'مثبتة على الجهاز'
      : bundle.source === 'apk'
        ? 'نسخة التطبيق المرفقة'
        : 'غير متاح';
  const purgeLabel =
    readCachePurge.status === 'done'
      ? 'تم'
      : readCachePurge.status === 'failed'
        ? `فشل — ${readCachePurge.error ?? 'خطأ'}`
        : 'معلَّق';
  const lines = [
    'تقرير تشخيص التطبيق',
    `مصدر الحزمة: ${bundleSource}`,
    `نقل بيانات الجهاز: ${migrationText(migration)}`,
    `حذف ذاكرة القراءة القديمة: ${purgeLabel}`,
    `الأصل المحلي: ${launch.localOrigin ? `نعم (${BUNDLED_ORIGIN})` : 'لا'}`,
    'أصول التنقلات:',
    ...(navigationOrigins.length === 0
      ? ['- غير مسجل']
      : navigationOrigins.map((origin) => `- ${origin}`)),
    `بدأ عامل الخدمة: ${launch.workerStart === null ? 'غير متاح' : launch.workerStart}`,
    `إقلاع بارد: ${launch.cold ? 'نعم' : 'لا'} (${launch.transferSize} بايت)`,
    `المستند: ${launch.documentMs} م.ث · الالتزام: ${launch.commitMs} م.ث${
      launch.loadMs === null ? '' : ` · التحميل: ${launch.loadMs} م.ث`
    }`,
    `ذاكرة القراءة: ${cache.last === null ? 'لم تُقرأ' : `${cache.last.tier} بعمر ${cache.last.ageMs} م.ث`}`,
    `إصابات: إقلاع ${cache.paints.bootstrap} · ذاكرة ${cache.paints.memory} · لقطة ${cache.paints.snapshot} · دائم ${cache.paints.durable} · شبكة ${cache.paints.network}`,
    `بلا نسخة: ${cache.misses}`,
    `المخزن الدائم: ${
      cache.durable === null
        ? 'غير متاح'
        : `${cache.durable.count} عنصرًا · ${cache.durable.bytes} بايت`
    }`,
    `الطابور: ${outbox.total}`,
    ...outbox.stores.map((store) => `- ${store.name}: ${store.count}`),
    'الجلسة:',
    ...(session.events.length === 0
      ? ['- لا سجلات بعد']
      : session.events.map((event) => {
          const flags = [
            event.network ? 'شبكة' : null,
            event.powerSave ? 'موفر الطاقة' : null,
            event.liveDocumentOwner ? 'صفحة الموقع أمام' : null,
          ].filter((flag): flag is string => flag !== null);
          const detail = event.detail === null ? '' : ` — ${event.detail}`;
          return `- ${event.operation}/${event.caller}: ${event.result} · ${event.source}${
            flags.length > 0 ? ` · ${flags.join(' · ')}` : ''
          } · ${event.durationMs} م.ث${detail}`;
        })),
    'المسارات:',
    ...routes.map(
      (route) =>
        `- ${route.pattern}: ${route.state ?? 'لم تُفتح بعد'}${route.draws === route.pattern ? '' : ` (${route.draws})`}`
    ),
  ];
  return lines.join('\n');
}

export type ShareOutcome = 'shared' | 'copied' | 'posted' | 'failed';

export interface ShareDeps extends ReportDeps {
  share?: (text: string) => Promise<boolean>;
  copy?: (text: string) => Promise<boolean>;
}

/**
 * The screen's one action: post the report, then hand its text to the share
 * sheet (or the clipboard when the WebView has no share).
 *
 * Posting first is deliberate — the box's evidence is the row, and a dismissed
 * share sheet must not lose the measurement. The outcome only says what the
 * member saw; the row is the record.
 */
export async function shareReport(
  snapshot: DiagnosticsSnapshot,
  deps: ShareDeps = {}
): Promise<ShareOutcome> {
  const report = buildLaunchReport(snapshot.launch, snapshot.cache);
  const posted = report === null ? false : await publishReport(report, deps);
  const text = reportText(snapshot);

  if (deps.share) {
    if (await deps.share(text)) return 'shared';
  } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'تقرير تشخيص التطبيق', text });
      return 'shared';
    } catch {
      // A dismissed sheet is the member's choice, not a failure; fall through to
      // the clipboard so the text is still somewhere they can send it from.
    }
  }

  if (deps.copy) {
    if (await deps.copy(text)) return 'copied';
  } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      // No clipboard permission: the post above is still the evidence.
    }
  }

  return posted ? 'posted' : 'failed';
}
