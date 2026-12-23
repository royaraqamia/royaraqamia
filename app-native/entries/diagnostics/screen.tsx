import { useEffect, useState } from 'react';
import { isBundledOrigin } from '@/shared/contracts/app-native';
import {
  collectDiagnostics,
  type BundleFacts,
  type CacheFacts,
  type DiagnosticsSnapshot,
  type LaunchFacts,
} from './snapshot';
import {
  buildLaunchReport,
  migrationText,
  reportText,
  shareReport,
  type ShareOutcome,
} from './report';

/**
 * The diagnostics screen (#2503, phase 1): the instrument phases 6 to 10 read
 * from a phone that has no console, no cable and no computer.
 *
 * It shows the launch's spans beside `workerStart` and `localOrigin`, the read
 * cache's first paint and its durable usage, the outbox depth, every bundled
 * route's last state, and the origin of each navigation the shell recorded
 * (#2508). One action sends the report: the aggregate half goes to
 * `/api/app-perf` so it is read back from the box, and the text — the route
 * list, outbox and navigation origins included — goes to the share sheet.
 */

const TIER_LABEL: Record<string, string> = {
  bootstrap: 'حمولة الإقلاع',
  memory: 'ذاكرة',
  snapshot: 'لقطة',
  durable: 'دائم',
  network: 'شبكة',
};

const STATE_LABEL: Record<string, string> = {
  painted: 'رُسم',
  'needs-connection': 'يحتاج اتصالًا',
  unavailable: 'غير متاح',
};

const OUTCOME_LABEL: Record<ShareOutcome, string> = {
  shared: 'أُرسل التقرير من نافذة المشاركة.',
  copied: 'نُسخ التقرير إلى الحافظة.',
  posted: 'وصل التقرير إلى الخادم؛ لا مشاركة متاحة.',
  failed: 'تعذّر إرسال التقرير. أعد المحاولة بعد الاتصال.',
};

function ms(value: number | null): string {
  return value === null ? 'غير متاح' : `${value} م.ث`;
}

function LaunchSection({ launch }: { launch: LaunchFacts }) {
  return (
    <section className="card">
      <h2>الإقلاع</h2>
      <dl>
        <dt>المستند</dt>
        <dd>{ms(launch.documentMs)}</dd>
        <dt>الالتزام</dt>
        <dd>{ms(launch.commitMs)}</dd>
        <dt>التحميل</dt>
        <dd>{ms(launch.loadMs)}</dd>
        <dt>بدأ عامل الخدمة</dt>
        <dd>
          {launch.workerStart === null ? 'لا سجل تنقّل' : ms(launch.workerStart)}
          {launch.workerStart === null ? null : (
            <span className="muted"> — {launch.ledByWorker ? 'عامله عامل' : 'لا عامل خدمة'}</span>
          )}
        </dd>
        <dt>الأصل المحلي</dt>
        <dd>{launch.localOrigin ? 'نعم، المستند من الحزمة' : 'لا، المستند من الموقع'}</dd>
        <dt>إقلاع بارد</dt>
        <dd>
          {launch.cold ? 'نعم' : 'لا'} <span className="muted">({launch.transferSize} بايت)</span>
        </dd>
      </dl>
      {launch.marks.length > 0 ? (
        <ul className="marks">
          {launch.marks.map((mark) => (
            <li key={mark.name}>
              <span dir="ltr">{mark.name}</span>
              <span dir="ltr">{mark.atMs} ms</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function BundleSection({ bundle }: { bundle: BundleFacts }) {
  const source =
    bundle.source === 'installed'
      ? 'حزمة مثبَّتة على الجهاز'
      : bundle.source === 'apk'
        ? 'نسخة التَّطبيق المرفقة'
        : 'غير متاح';
  return (
    <section className="card">
      <h2>الحزمة</h2>
      <dl>
        <dt>المصدر</dt>
        <dd>{source}</dd>
      </dl>
    </section>
  );
}

function MigrationSection({ snapshot }: { snapshot: DiagnosticsSnapshot }) {
  const { migration, readCachePurge } = snapshot;
  const purgeLabel =
    readCachePurge.status === 'done'
      ? 'تم حذف ذاكرة القراءة القديمة'
      : readCachePurge.status === 'failed'
        ? `تعذَّر حذف ذاكرة القراءة القديمة — ${readCachePurge.error ?? 'خطأ'}`
        : 'بانتظار حذف ذاكرة القراءة القديمة';
  return (
    <section className="card">
      <h2>نقل بيانات الجهاز</h2>
      <p className="headline">{migrationText(migration)}</p>
      {migration.completedAt === null ? null : (
        <p className="muted" dir="ltr">
          {new Date(migration.completedAt).toISOString()}
        </p>
      )}
      <p className="muted">{purgeLabel}</p>
    </section>
  );
}

function NavigationSection({ origins }: { origins: string[] }) {
  return (
    <section className="card">
      <h2>أصول التنقلات</h2>
      {origins.length === 0 ? (
        <p className="muted">لم تُسجّل أي تنقلات بعد.</p>
      ) : (
        <ul className="routes">
          {origins.map((origin, index) => (
            <li key={`${origin}-${index}`}>
              <span dir="ltr">{origin}</span>
              <span className="muted">{isBundledOrigin(origin) ? 'الحزمة' : 'الموقع'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CacheSection({ cache }: { cache: CacheFacts }) {
  return (
    <section className="card">
      <h2>ذاكرة القراءة</h2>
      <p className="headline">
        {cache.last === null
          ? 'لم تُقرأ أي نسخة في هذا المستند بعد.'
          : `آخر رسم من ${TIER_LABEL[cache.last.tier] ?? cache.last.tier}، عمره ${cache.last.ageMs} م.ث.`}
      </p>
      <dl>
        {Object.entries(cache.paints).map(([tier, count]) => (
          <div key={tier} className="pair">
            <dt>{TIER_LABEL[tier] ?? tier}</dt>
            <dd>{count}</dd>
          </div>
        ))}
        <dt>بلا نسخة</dt>
        <dd>{cache.misses}</dd>
        <dt>المخزن الدائم</dt>
        <dd>
          {cache.durable === null
            ? 'غير متاح'
            : `${cache.durable.count} عنصرًا · ${cache.durable.bytes} بايت`}
        </dd>
      </dl>
    </section>
  );
}

function OutboxSection({ snapshot }: { snapshot: DiagnosticsSnapshot }) {
  return (
    <section className="card">
      <h2>الطابور</h2>
      <p className="headline">
        {snapshot.outbox.total === 0
          ? 'لا كتابات معلّقة على الجهاز.'
          : `${snapshot.outbox.total} كتابة معلّقة في ${snapshot.outbox.stores.length} مخزن.`}
      </p>
      {snapshot.outbox.stores.length > 0 ? (
        <ul className="stores">
          {snapshot.outbox.stores.map((store) => (
            <li key={store.name}>
              <span dir="ltr">{store.name}</span>
              <span dir="ltr">{store.count}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function SessionSection({ session }: { session: DiagnosticsSnapshot['session'] }) {
  return (
    <section className="card">
      <h2>الجلسة</h2>
      <p className="muted">آخر محاولات الاستعادة والتجديد على الجهاز، دون رموز أو بيانات حساب.</p>
      {session.events.length === 0 ? (
        <p className="muted">لا سجلات جلسة بعد.</p>
      ) : (
        <ul className="routes">
          {session.events.map((event, index) => (
            <li key={`${event.at}-${index}`}>
              <span dir="ltr">
                {event.operation}/{event.caller}: {event.result} · {event.source}
                {event.network ? ' · net' : ''}
                {event.powerSave ? ' · saver' : ''}
                {event.liveDocumentOwner ? ' · live-page' : ''} · {event.durationMs}ms
                {event.detail === null ? '' : ` — ${event.detail}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RoutesSection({ snapshot }: { snapshot: DiagnosticsSnapshot }) {
  return (
    <section className="card">
      <h2>المسارات المحلية</h2>
      <p className="muted">كل مسار تحمله الحزمة، وآخر حالة رآها المستند الذي رسمه.</p>
      <ul className="routes">
        {snapshot.routes.map((route) => (
          <li key={route.pattern}>
            <span dir="ltr">{route.pattern}</span>
            <span className={route.state === null ? 'muted' : `state state-${route.state}`}>
              {route.state === null ? 'لم تُفتح بعد' : (STATE_LABEL[route.state] ?? route.state)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DiagnosticsScreen() {
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void collectDiagnostics().then((collected) => {
      if (!cancelled) setSnapshot(collected);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function send() {
    if (snapshot === null || sending) return;
    setSending(true);
    setOutcome(await shareReport(snapshot));
    setSending(false);
  }

  return (
    <main className="screen">
      <header>
        <h1>تشخيص التطبيق</h1>
        <p className="muted">
          يُقرأ من الجهاز ويُرسل إلى الخادم. أرقام هذا المستند هي ما تقيسه البوابات على الهاتف.
        </p>
      </header>

      {snapshot === null ? (
        <p className="muted">يُجمع التشخيص…</p>
      ) : (
        <>
          <LaunchSection launch={snapshot.launch} />
          <BundleSection bundle={snapshot.bundle} />
          <MigrationSection snapshot={snapshot} />
          <NavigationSection origins={snapshot.navigationOrigins} />
          <CacheSection cache={snapshot.cache} />
          <OutboxSection snapshot={snapshot} />
          <SessionSection session={snapshot.session} />
          <RoutesSection snapshot={snapshot} />
          <button type="button" onClick={send} disabled={sending}>
            {sending ? 'يتم الإرسال…' : 'إرسال التقرير'}
          </button>
          {outcome === null ? null : (
            <p className={outcome === 'failed' ? 'outcome outcome-failed' : 'outcome'}>
              {OUTCOME_LABEL[outcome]}
            </p>
          )}
          <p className="muted small">
            {buildLaunchReport(snapshot.launch, snapshot.cache) === null
              ? 'لا تقرير صالح: لم يُقَس إقلاع هذا المستند.'
              : 'التقرير المرسل يحمل الإقلاع والذاكرة فقط؛ الحزمة والمسارات والطابور وأصول التنقلات وسجل الجلسة تبقى على الجهاز.'}
          </p>
        </>
      )}

      <details className="card raw">
        <summary>النص الذي ستشاركه</summary>
        {snapshot === null ? null : <pre dir="ltr">{reportText(snapshot)}</pre>}
      </details>
    </main>
  );
}
