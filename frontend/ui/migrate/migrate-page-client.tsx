'use client';

import { useCallback, useEffect, useState } from 'react';

import { BUNDLED_ORIGIN } from '@/shared/contracts/app-native';
import {
  GUEST_IDENTITY,
  readPersistedIdentity,
  type LocalIdentity,
} from '@/frontend/shared/local-store/identity';
import {
  deleteIdentityData,
  deleteLegacyReadCacheData,
} from '@/frontend/shared/local-store/migration-delete';
import {
  DeviceEnumerationUnavailableError,
  DeviceMigrationTooLargeError,
  exportIdentityData,
  type DeviceMigrationExport,
} from '@/frontend/shared/local-store/migration-export';
import { deviceMigrationBridge } from '@/frontend/shared/local-store/migration-bridge';
import {
  ensureMigrationRecord,
  findMigrationRecord,
  saveMigrationRecord,
} from '@/frontend/shared/local-store/migration-records';
import {
  hasNativeAuthBridge,
  nativeAuthAccessToken,
  nativeAuthRestore,
} from '@/frontend/shared/native-auth';
import type {
  DeviceMigrationConfirmResult,
  DeviceMigrationPayload,
} from '@/shared/contracts/device-migration';

/**
 * `/migrate` runs at the old origin, inside the installed app's WebView
 * (#2514, ADR-0283). It has two jobs, decided by the query string:
 *
 * - no `?done=`: read what the server cannot reconstruct — the outbox that had
 *   not drained, a guest's rows, the local composer drafts — and upload one
 *   copy per identity.
 * - `?done=<id>[,<id>]`: the bundle pulled those copies. The page offers an
 *   explicit cleanup button (or runs it in the shell's handoff); only ids and
 *   tokens this device stored can confirm, delete their old origin's databases
 *   after the server says yes, and record the confirmation. This is the only
 *   place anything is deleted, and loading the URL alone never changes state.
 *
 * One copy per identity, not one copy: a guest's rows must arrive without the
 * account that happens to install the app, so the guest upload carries no user
 * id and is claimed at the first sign-in. The account's copy is proven by the
 * session cookie on this origin.
 *
 * With `?handoff=1` inside the shell's own WebView the page hands the uploaded
 * ids to the native bridge and returns to `https://localhost`; the bundle then
 * pulls and restores them, and sends the page back here with `?done=` + the
 * confirmed ids so the old copy is deleted only after the pull confirmed.
 */

type Phase =
  | 'preparing'
  | 'ready'
  | 'uploading'
  | 'done'
  | 'failed'
  | 'unsupported'
  | 'too-large'
  | 'checking'
  | 'not-consumed'
  | 'cleanup-ready'
  | 'cleaned';

interface Prepared {
  identity: LocalIdentity;
  data: DeviceMigrationExport;
  cleanupToken: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_IDENTITY = /^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toIdentity(value: string | null): LocalIdentity | null {
  if (value === GUEST_IDENTITY) return value;
  if (value && USER_IDENTITY.test(value)) return value as LocalIdentity;
  return null;
}

function doneIdsOf(search: string): string[] {
  const raw = new URLSearchParams(search).get('done') ?? '';
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => UUID.test(value));
}

async function prepare(): Promise<Prepared[]> {
  const remembered = readPersistedIdentity();
  const identities: LocalIdentity[] =
    remembered && remembered !== GUEST_IDENTITY ? [remembered, GUEST_IDENTITY] : [GUEST_IDENTITY];

  const prepared: Prepared[] = [];
  for (const identity of identities) {
    const record = ensureMigrationRecord(identity);
    const data = await exportIdentityData({ identity, migrationId: record.migrationId });
    if (!data.empty) {
      prepared.push({ identity, data, cleanupToken: record.cleanupToken });
    }
  }
  return prepared;
}

async function upload(payload: DeviceMigrationPayload, cleanupToken: string): Promise<string> {
  const response = await fetch('/api/device/migration', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, cleanupToken }),
  });
  if (!response.ok) throw new Error(`upload answered ${response.status}`);
  const body = (await response.json().catch(() => null)) as { cleanupToken?: unknown } | null;
  return typeof body?.cleanupToken === 'string' && body.cleanupToken.length > 0
    ? body.cleanupToken
    : cleanupToken;
}

async function confirm(
  migrationId: string,
  cleanupToken: string
): Promise<DeviceMigrationConfirmResult> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (hasNativeAuthBridge()) {
    // A member whose old-origin cookie has expired can still prove the account
    // through the shell's native session, which the bundle has already restored.
    try {
      await nativeAuthRestore();
    } catch {
      // Fall through to the cookie; the server refuses an unproven row.
    }
    const token = nativeAuthAccessToken();
    if (token) headers.authorization = `Bearer ${token}`;
  }
  const response = await fetch('/api/device/migration/confirm', {
    method: 'POST',
    headers,
    body: JSON.stringify({ version: 1, migrationId, cleanupToken }),
  });
  if (!response.ok) throw new Error(`confirm answered ${response.status}`);
  return (await response.json()) as DeviceMigrationConfirmResult;
}

/**
 * Asks whether the bundle pulled every copy, then deletes each confirmed
 * identity. Only ids this device stored, paired with their cleanup token, may
 * be confirmed or deleted: a crafted `?done=` link has no local record to match.
 */
async function finish(migrationIds: readonly string[], handoff: boolean): Promise<Phase> {
  const localRecords = migrationIds.map((migrationId) => findMigrationRecord(migrationId));
  if (localRecords.some((record) => !record || !record.cleanupToken)) return 'not-consumed';

  const identities: LocalIdentity[] = [];
  for (let index = 0; index < migrationIds.length; index++) {
    const migrationId = migrationIds[index]!;
    const record = localRecords[index]!;
    if (record.migrationId.toLowerCase() !== migrationId.toLowerCase() || !record.cleanupToken) {
      return 'not-consumed';
    }
    const result = await confirm(migrationId, record.cleanupToken);
    if (!result.consumed) return 'not-consumed';
    const identity = toIdentity(result.identity);
    if (!identity) throw new Error('the server returned an unknown identity');
    if (identity !== record.identity) {
      throw new Error('the confirmed identity does not match this device’s record');
    }
    identities.push(identity);
  }

  for (const identity of new Set(identities)) {
    await deleteIdentityData({ identity });
  }
  // Plaintext pre-bundle read caches are not carried across the origin; remove
  // every leftover one as part of the same old-origin cleanup (ADR-0285).
  await deleteLegacyReadCacheData();

  if (handoff) {
    const bridge = deviceMigrationBridge();
    if (bridge?.cleaned) {
      bridge.cleaned(JSON.stringify(migrationIds));
      if (typeof window !== 'undefined') window.location.replace(`${BUNDLED_ORIGIN}/`);
    }
  }
  return 'cleaned';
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
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const [handoff, setHandoff] = useState(false);

  const start = useCallback(async () => {
    setPhase('uploading');
    try {
      const uploaded: Prepared[] = [];
      for (const entry of prepared) {
        const cleanupToken = await upload(entry.data.payload, entry.cleanupToken);
        const confirmed = { ...entry, cleanupToken };
        saveMigrationRecord(entry.identity, entry.data.payload.migrationId, cleanupToken);
        uploaded.push(confirmed);
      }
      const bridge = handoff ? deviceMigrationBridge() : undefined;
      if (bridge?.handoff) {
        bridge.handoff(
          JSON.stringify(
            uploaded.map((entry) => ({
              migrationId: entry.data.payload.migrationId,
              identity: entry.identity,
              records: entry.data.records,
              bytes: entry.data.bytes,
              cleanupToken: entry.cleanupToken,
            }))
          )
        );
        setPhase('done');
        window.location.replace(`${BUNDLED_ORIGIN}/`);
        return;
      }
      setPhase('done');
    } catch {
      setPhase('failed');
    }
  }, [prepared, handoff]);

  const retryFinish = useCallback(
    async (ids: readonly string[]) => {
      setPhase('checking');
      try {
        setPhase(await finish(ids, handoff));
      } catch {
        setPhase('failed');
      }
    },
    [handoff]
  );

  useEffect(() => {
    let cancelled = false;
    const search = window.location.search;
    const params = new URLSearchParams(search);
    const ids = doneIdsOf(search);
    const shellHandoff = params.get('handoff') === '1' && deviceMigrationBridge() !== undefined;
    setHandoff(shellHandoff);

    void (async () => {
      if (ids.length > 0) {
        setDoneIds(ids);
        if (!shellHandoff) {
          // Merely opening a `?done=` link is not consent to erase anything;
          // the button (or the shell's handoff) is the deliberate action.
          setPhase('cleanup-ready');
          return;
        }
        setPhase('checking');
        try {
          const next = await finish(ids, shellHandoff);
          if (!cancelled) setPhase(next);
        } catch {
          if (!cancelled) setPhase('failed');
        }
        return;
      }

      try {
        const entries = await prepare();
        if (cancelled) return;
        setPrepared(entries);
        setRecords(entries.reduce((total, entry) => total + entry.data.records, 0));
        setBytes(entries.reduce((total, entry) => total + entry.data.bytes, 0));
        setPhase(entries.length === 0 ? 'done' : 'ready');
        if (entries.length === 0 && shellHandoff) {
          const bridge = deviceMigrationBridge();
          try {
            await deleteLegacyReadCacheData();
          } catch {
            if (!cancelled) setPhase('failed');
            return;
          }
          bridge?.noData?.();
          window.location.replace(`${BUNDLED_ORIGIN}/`);
        }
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

  useEffect(() => {
    if (phase === 'ready' && handoff && deviceMigrationBridge() !== undefined) {
      void start();
    }
  }, [phase, handoff, start]);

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
          `جاهز لنقل ${records} سجل (${Math.ceil(bytes / 1024)} كيلوبايت) من ${prepared.length === 2 ? 'الحساب والزَّائر' : identityLabel(prepared[0]?.identity ?? GUEST_IDENTITY)}.`}
        {phase === 'uploading' && 'جاري رفع النُّسخة…'}
        {phase === 'done' &&
          'تم. أكمل من التَّطبيق: سيقرأ النُّسخة بعد التَّحديث، ثم افتح هذه الصَّفحة من جديد لتحذف نسخة هذا الأصل.'}
        {phase === 'failed' && 'تعذَّر إتمام النَّقل. تحقَّق من الاتِّصال ثم أعد المحاولة.'}
        {phase === 'unsupported' &&
          'هذا المتصفِّح لا يستطيع قراءة قاعدة البيانات المحلِّيَّة. افتح الصَّفحة من التَّطبيق.'}
        {phase === 'too-large' &&
          `حجم البيانات أكبر من الحدّ المسموح (${message} بايت). أبلغ الدَّعم بهذا الرَّقم.`}
        {phase === 'checking' && 'جاري التَّحقُّق من وصول النُّسخة…'}
        {phase === 'not-consumed' &&
          'لم يكتمل نقل البيانات إلى التَّطبيق بعد. افتح التَّطبيق ليقرأ النُّسخة ثم عُد إلى هذه الصَّفحة.'}
        {phase === 'cleanup-ready' &&
          'نسخة هذا الأصل جاهزة للحذف بعد تأكيد وصولها إلى التَّطبيق. لن يُحذف شيء قبل ضغطك على زر الحذف.'}
        {phase === 'cleaned' &&
          'تم حذف نسخة هذا الأصل بعد وصول البيانات إلى التَّطبيق. لم يبقَ على الجهاز ما يحملها.'}
      </div>

      {!['checking', 'cleanup-ready', 'cleaned', 'not-consumed'].includes(phase) && (
        <p className="text-xs leading-6 text-zinc-500 dark:text-zinc-400">
          لا تُنقل المرفقات والوسائط (الصُّور والتَّسجيلات الصَّوتيَّة)؛ أعد إرسالها من التَّطبيق بعد التَّحديث.
          ولا يُحذف شيء من هذا الأصل قبل أن يؤكِّد التَّطبيق وصول النُّسخة.
        </p>
      )}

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

      {phase === 'cleanup-ready' && (
        <button
          type="button"
          onClick={() => void retryFinish(doneIds)}
          data-testid="migrate-cleanup"
          className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500"
        >
          احذف نسخة هذا الأصل
        </button>
      )}

      {phase === 'failed' && (
        <button
          type="button"
          onClick={() => (doneIds.length > 0 ? void retryFinish(doneIds) : void start())}
          data-testid="migrate-retry"
          className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:text-zinc-100 dark:hover:bg-zinc-900"
        >
          أعد المحاولة
        </button>
      )}
    </main>
  );
}
