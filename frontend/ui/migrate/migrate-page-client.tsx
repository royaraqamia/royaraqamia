'use client';

import { useCallback, useEffect, useState } from 'react';

import {
  GUEST_IDENTITY,
  readPersistedIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  DeviceEnumerationUnavailableError,
  DeviceMigrationTooLargeError,
  exportIdentityData,
  type DeviceMigrationExport,
} from '@/frontend/shared/local-store/migration-export';
import type { DeviceMigrationPayload } from '@/shared/contracts/device-migration';

/**
 * `/migrate` runs at the old origin, inside the installed app's WebView
 * (#2514, ADR-0283). It is the only document that can still see
 * `royaraqamia.com`'s IndexedDB, so it reads what the server cannot
 * reconstruct — the outbox that had not drained, a guest's rows, and the local
 * composer drafts — and uploads one copy per identity.
 *
 * One copy per identity, not one copy: a guest's rows must arrive without the
 * account that happens to install the app, so the guest upload carries no
 * user id and is claimed at the first sign-in. The account's copy is marked
 * proven only when the session cookie on this origin says the same account.
 *
 * Nothing is deleted here. The old origin keeps its copy until the bundle's
 * pull confirms (phase 10), because until then it is also the rollback's
 * safety net. The page says what moved and what did not; the app reads the
 * migration ids out of this document.
 */

type Phase = 'preparing' | 'ready' | 'uploading' | 'done' | 'failed' | 'unsupported' | 'too-large';

interface Prepared {
  identity: LocalIdentity;
  data: DeviceMigrationExport;
}

const STORAGE_PREFIX = 'royaraqamia:device-migration:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The migration id this device already used for one identity. Keeping it in
 * `localStorage` is what makes a retry idempotent: the server keeps the first
 * row and its expiry, and the app pulls the same id it would have pulled.
 */
function migrationIdFor(identity: LocalIdentity): string {
  const key = `${STORAGE_PREFIX}${identity}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && UUID.test(existing)) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

async function prepare(): Promise<Prepared[]> {
  const remembered = readPersistedIdentity();
  const identities: LocalIdentity[] =
    remembered && remembered !== GUEST_IDENTITY ? [remembered, GUEST_IDENTITY] : [GUEST_IDENTITY];

  const prepared: Prepared[] = [];
  for (const identity of identities) {
    const data = await exportIdentityData({ identity, migrationId: migrationIdFor(identity) });
    if (!data.empty) prepared.push({ identity, data });
  }
  return prepared;
}

async function upload(payload: DeviceMigrationPayload): Promise<void> {
  const response = await fetch('/api/device/migration', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`upload answered ${response.status}`);
}

function identityLabel(identity: LocalIdentity): string {
  return identity === GUEST_IDENTITY ? 'الزَّائر' : 'الحساب';
}

export function MigratePageClient() {
  const [phase, setPhase] = useState<Phase>('preparing');
  const [prepared, setPrepared] = useState<Prepared[]>([]);
  const [bytes, setBytes] = useState(0);
  const [records, setRecords] = useState(0);
  const [message, setMessage] = useState('');

  const start = useCallback(async () => {
    setPhase('uploading');
    try {
      for (const entry of prepared) await upload(entry.data.payload);
      setPhase('done');
    } catch {
      setPhase('failed');
    }
  }, [prepared]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const entries = await prepare();
        if (cancelled) return;
        setPrepared(entries);
        setRecords(entries.reduce((total, entry) => total + entry.data.records, 0));
        setBytes(entries.reduce((total, entry) => total + entry.data.bytes, 0));
        setPhase(entries.length === 0 ? 'done' : 'ready');
      } catch (error) {
        if (cancelled) return;
        if (error instanceof DeviceEnumerationUnavailableError) setPhase('unsupported');
        else if (error instanceof DeviceMigrationTooLargeError) {
          setMessage(String(error.bytes));
          setPhase('too-large');
        } else {
          setMessage(String(error));
          setPhase('failed');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-5 py-10">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
          نقل بيانات الجهاز
        </h1>
        <p className="text-sm leading-7 text-zinc-600 dark:text-zinc-300">
          ينقل هذا التَّطبيق بيانات الجهاز المحفوظة في المتصفِّح إلى نسخته الجديدة، مرَّة واحدة: ما لم
          يُرسل بعد، وبيانات الزَّائر، والمسوَّدات غير المنشورة. أمَّا صفوف الحساب فتعود من الخادم من تلقاء
          نفسها.
        </p>
      </header>

      <div
        role="status"
        aria-live="polite"
        data-testid="migrate-status"
        className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm leading-7 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
      >
        {phase === 'preparing' && 'جاري فحص بيانات الجهاز…'}
        {phase === 'ready' &&
          `جاهز لنقل ${records} سجلًّا (${Math.ceil(bytes / 1024)} كيلوبايت) من ${prepared.length === 2 ? 'الحساب والزَّائر' : identityLabel(prepared[0]?.identity ?? GUEST_IDENTITY)}.`}
        {phase === 'uploading' && 'جاري رفع النُّسخة…'}
        {phase === 'done' &&
          'تم. أكمل من التَّطبيق: سيقرأ النُّسخة بعد التَّحديث ويزيلها من هذا الأصل بعد التَّأكيد.'}
        {phase === 'failed' && 'تعذَّر إتمام النَّقل. تحقَّق من الاتِّصال ثم أعد المحاولة.'}
        {phase === 'unsupported' &&
          'هذا المتصفِّح لا يستطيع قراءة قاعدة البيانات المحلِّيَّة. افتح الصَّفحة من التَّطبيق.'}
        {phase === 'too-large' &&
          `حجم البيانات أكبر من الحدّ المسموح (${message} بايت). أبلغ الدَّعم بهذا الرَّقم.`}
      </div>

      <p className="text-xs leading-6 text-zinc-500 dark:text-zinc-400">
        لا تُنقل المرفقات والوسائط (الصُّور والتَّسجيلات الصَّوتيَّة)؛ أعد إرسالها من التَّطبيق بعد التَّحديث.
        ولا يُحذف شيء من هذا الأصل قبل أن يؤكِّد التَّطبيق وصول النُّسخة.
      </p>

      {phase === 'ready' && (
        <button
          type="button"
          onClick={() => void start()}
          data-testid="migrate-start"
          className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500"
        >
          ابدأ النَّقل
        </button>
      )}

      {phase === 'failed' && (
        <button
          type="button"
          onClick={() => void start()}
          data-testid="migrate-retry"
          className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-900"
        >
          أعد المحاولة
        </button>
      )}
    </main>
  );
}
