'use client';

import {
  AGENT_CONSOLE_ORIGIN_COPY,
  AGENT_CONSOLE_OUTCOME_COPY,
  AGENT_CONSOLE_STATE_COPY,
  AGENT_CONSOLE_CAUSE_COPY,
} from '@/shared/contracts/agent-console-constants';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';

import {
  getAgentConsole,
  revokeAgentConsoleGrant,
  setAgentConsolePaused,
} from '@/frontend/api/agent-console';
import { activeDateCalendar } from '@/frontend/shared/date-calendar-active';
import { AdminPageHeader } from '@/frontend/ui/admin/admin-page-header';
import { Button } from '@/frontend/ui/primitives/button';
import { EmptyState } from '@/frontend/ui/primitives/empty-state';
import { Skeleton } from '@/frontend/ui/primitives/skeleton';
import { ConfirmDialog } from '@/frontend/ui/shared/confirm-dialog';
import type { AgentConsoleGrant, AgentConsoleSnapshot } from '@/shared/contracts/agent-console';
import type { DateCalendar } from '@/shared/date-calendar';
import { dateDisplayLocale } from '@/shared/date-display';

/** Arabic words with Latin digits, in the calendar the operator is reading. */
const WHEN = new Map<DateCalendar, Intl.DateTimeFormat>();

function whenFormatter(calendar: DateCalendar): Intl.DateTimeFormat {
  const cached = WHEN.get(calendar);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(dateDisplayLocale(calendar), {
    dateStyle: 'medium',
    timeStyle: 'short',
    calendar: calendar === 'hijri' ? 'islamic-umalqura' : 'gregory',
    numberingSystem: 'latn',
  });
  WHEN.set(calendar, formatter);
  return formatter;
}

function when(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : whenFormatter(activeDateCalendar()).format(date);
}

function shortId(value: string): string {
  return value.slice(0, 8);
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-border/60 bg-card/85 p-4 sm:p-5">
      <div className="space-y-1">
        <h2 className="text-sm font-bold text-foreground">{title}</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border/60 bg-background/60 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p dir="ltr" className="font-digits tabular-nums text-lg font-bold text-foreground">
        {value}
      </p>
    </div>
  );
}

function TableHead({ labels }: { labels: string[] }) {
  return (
    <thead>
      <tr className="border-b border-border/60">
        {labels.map((label) => (
          <th
            key={label}
            scope="col"
            className="p-2 text-start text-xs font-bold text-muted-foreground"
          >
            {label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/**
 * What the agent did, may do, costs and failed at (#1450).
 *
 * This page draws only the contract's ids, counts, fixed states and sentences
 * the member's own screens already store. There is no question, task prompt,
 * memory text or tool argument on this surface, and no control writes into a
 * member's row except the explicit revoke of one grant.
 */
export function AgentConsoleView() {
  const [snapshot, setSnapshot] = useState<AgentConsoleSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [switchTo, setSwitchTo] = useState<boolean | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AgentConsoleGrant | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      setSnapshot(await getAgentConsole());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const applySwitch = async () => {
    if (switchTo === null) return;
    setBusy(true);
    setNotice('');
    try {
      await setAgentConsolePaused(switchTo);
      setNotice(
        switchTo
          ? 'أُوقفت كل التشغيلات المجدولة. لا تُؤخذ مهام جديدة.'
          : 'استُؤنفت التشغيلات المجدولة.'
      );
      await load();
    } catch {
      setNotice('تعذّر تغيير حالة التشغيلات المجدولة.');
    } finally {
      setBusy(false);
      setSwitchTo(null);
    }
  };

  const applyRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    setNotice('');
    try {
      await revokeAgentConsoleGrant(revokeTarget.id);
      setNotice('أُلغي الإذن.');
      await load();
    } catch {
      setNotice('تعذّر إلغاء الإذن.');
    } finally {
      setBusy(false);
      setRevokeTarget(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 px-4 pb-10 pt-2 sm:px-6 sm:pb-12">
      <AdminPageHeader title="لوحة الوكيل">
        <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          ما فعله الوكيل، وما أُذن له به، وما كلّفه، وأين فشل. يُعرض منها الإجراء وسطر الإذن فقط؛ لا
          سؤال ولا نص محادثة ولا مهمة ولا ذاكرة هنا.
        </p>
      </AdminPageHeader>

      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="جاري تحميل لوحة الوكيل">
          {[0, 1, 2].map((key) => (
            <div key={key} className="rounded-2xl border border-border/60 bg-card p-4">
              <Skeleton className="mb-3 h-4 w-48" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm font-bold text-foreground">تعذّر تحميل لوحة الوكيل.</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void load()}
            className="mt-3"
          >
            إعادة المحاولة
          </Button>
        </div>
      ) : !snapshot ? (
        <EmptyState icon={ShieldCheck} title="لا أعداد بعد" description="لم يُسجَّل عمل للوكيل بعد." />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={busy}
              className="ms-auto gap-2 rounded-full"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              تحديث
            </Button>
          </div>
          {notice && (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          )}

          <Section
            title="الحصيلة"
            description="أعداد اليوم وحالة التشغيلات. الأرقام لاتينية، والذاكرة تُعدّ بلا عرض لما تحفظه."
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <Stat label="أدوار فاشلة" value={snapshot.counts.failedTurns} />
              <Stat label="أدوار قيد التنفيذ" value={snapshot.counts.turnsInFlight} />
              <Stat label="تشغيلات قيد التنفيذ" value={snapshot.counts.runningTasks} />
              <Stat label="إجراءات" value={snapshot.counts.actions} />
              <Stat label="أذونات سارية" value={snapshot.counts.liveGrants} />
              <Stat label="مهام" value={snapshot.counts.tasks} />
              <Stat label="ذكريات" value={snapshot.counts.memories} />
              <Stat label="رموز اليوم" value={snapshot.counts.tokensToday} />
            </div>
          </Section>

          <Section
            title="إيقاف التشغيلات المجدولة"
            description="يمنع أخذ أي مهمة جديدة في هذا النشر. لا يغيّر إعدادات الأعضاء ولا يوقف محادثة جارية."
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {snapshot.paused ? 'التشغيلات المجدولة موقوفة.' : 'التشغيلات المجدولة تعمل.'}
              </span>
              <Button
                type="button"
                variant={snapshot.paused ? 'default' : 'destructive'}
                size="sm"
                onClick={() => setSwitchTo(!snapshot.paused)}
                disabled={busy}
                className="gap-2 rounded-full"
              >
                {snapshot.paused ? (
                  <ShieldCheck className="size-4" aria-hidden="true" />
                ) : (
                  <ShieldOff className="size-4" aria-hidden="true" />
                )}
                {snapshot.paused ? 'استئناف التشغيلات المجدولة' : 'إيقاف كل التشغيلات المجدولة'}
              </Button>
            </div>
          </Section>

          <Section
            title="الأدوار الفاشلة"
            description="كل دور بجملة الفشل التي حفظها وعدد المحاولات التي بذلها. لا يُعرض ما كتبه العضو."
          >
            {snapshot.failedTurns.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا أدوار فاشلة.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">الأدوار الفاشلة وعدد محاولاتها</caption>
                  <TableHead labels={['الوقت', 'النوع', 'المحاولات', 'الفشل', 'العضو']} />
                  <tbody>
                    {snapshot.failedTurns.map((turn) => (
                      <tr key={turn.id} className="border-b border-border/40 last:border-b-0">
                        <td className="p-2 text-xs">{when(turn.createdAt)}</td>
                        <td className="p-2 text-xs">{AGENT_CONSOLE_ORIGIN_COPY[turn.origin]}</td>
                        <td dir="ltr" className="p-2 font-digits tabular-nums">
                          {turn.attempts}
                        </td>
                        <td className="p-2">{turn.failure}</td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(turn.memberId)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            title="قيد التنفيذ"
            description="التشغيلات المجدولة أدوار بلا شاهد، والأدوار الأخرى محادثات. تُعرض كل واحدة في سطرها."
          >
            <h3 className="text-xs font-bold text-muted-foreground">تشغيلات مجدولة</h3>
            {snapshot.runs.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا تشغيل مجدول قيد التنفيذ.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">التشغيلات المجدولة قيد التنفيذ</caption>
                  <TableHead labels={['المهمة', 'العضو', 'البداية', 'الانتهاء', 'المحاولات']} />
                  <tbody>
                    {snapshot.runs.map((run) => (
                      <tr key={run.id} className="border-b border-border/40 last:border-b-0">
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(run.taskId)}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(run.userId)}
                        </td>
                        <td className="p-2 text-xs">{when(run.startedAt)}</td>
                        <td className="p-2 text-xs">{when(run.leaseExpiresAt)}</td>
                        <td dir="ltr" className="p-2 font-digits tabular-nums">
                          {run.attempts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3 className="pt-2 text-xs font-bold text-muted-foreground">أدوار المحادثات</h3>
            {snapshot.inFlightTurns.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا دور قيد الانتظار.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">أدوار المحادثات قيد الانتظار أو التنفيذ</caption>
                  <TableHead labels={['الدور', 'النوع', 'الحالة', 'الوقت']} />
                  <tbody>
                    {snapshot.inFlightTurns.map((turn) => (
                      <tr key={turn.id} className="border-b border-border/40 last:border-b-0">
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(turn.id)}
                        </td>
                        <td className="p-2 text-xs">{AGENT_CONSOLE_ORIGIN_COPY[turn.origin]}</td>
                        <td className="p-2 text-xs">{AGENT_CONSOLE_STATE_COPY[turn.state]}</td>
                        <td className="p-2 text-xs">{when(turn.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            title="الإجراءات"
            description="ما نفّذه الوكيل أو اقترحه أو رُفض، ولماذا. الجملة من سطر الإجراء نفسه؛ لا وسيط ولا نتيجة خام."
          >
            {snapshot.actions.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا إجراءات مسجلة.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">إجراءات الوكيل</caption>
                  <TableHead labels={['الوقت', 'الأداة', 'المنتج', 'النتيجة', 'السبب']} />
                  <tbody>
                    {snapshot.actions.map((action) => (
                      <tr key={action.id} className="border-b border-border/40 last:border-b-0">
                        <td className="p-2 text-xs">{when(action.createdAt)}</td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {action.tool}
                        </td>
                        <td className="p-2 text-xs">{action.product}</td>
                        <td className="p-2 text-xs">
                          {AGENT_CONSOLE_OUTCOME_COPY[action.outcome]}
                        </td>
                        <td className="p-2 text-xs">{AGENT_CONSOLE_CAUSE_COPY[action.cause]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            title="الأذونات"
            description="إذن أداة واحدة في كل سطر. الإلغاء هو الكتابة الوحيدة في بيانات عضو على هذه الصفحة."
          >
            {snapshot.grants.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا أذونات مسجلة.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">أذونات أدوات الوكيل</caption>
                  <TableHead labels={['الأداة', 'العضو', 'مُنح', 'آخر استخدام', 'الحالة', '']} />
                  <tbody>
                    {snapshot.grants.map((grant) => (
                      <tr key={grant.id} className="border-b border-border/40 last:border-b-0">
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {grant.toolId}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(grant.userId)}
                        </td>
                        <td className="p-2 text-xs">{when(grant.grantedAt)}</td>
                        <td className="p-2 text-xs">{when(grant.lastUsedAt)}</td>
                        <td className="p-2 text-xs">{grant.revokedAt ? 'ملغى' : 'ساري'}</td>
                        <td className="p-2 text-xs">
                          {!grant.revokedAt && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => setRevokeTarget(grant)}
                            >
                              إلغاء الإذن
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            title="المهام"
            description="جدول كل مهمة ومنطقتها الزمنية وحدّها. لا يُعرض نص المهمة ولا نتيجتها الأخيرة."
          >
            {snapshot.tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا مهام مسجلة.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">مهام الوكيل المجدولة</caption>
                  <TableHead
                    labels={['المهمة', 'العضو', 'النوع', 'الحالة', 'التالية', 'المنطقة']}
                  />
                  <tbody>
                    {snapshot.tasks.map((task) => (
                      <tr key={task.id} className="border-b border-border/40 last:border-b-0">
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(task.id)}
                        </td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(task.userId)}
                        </td>
                        <td dir="ltr" className="p-2 text-xs">
                          {task.kind}
                        </td>
                        <td className="p-2 text-xs">{task.status}</td>
                        <td className="p-2 text-xs">{when(task.nextRunAt)}</td>
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {task.timezone}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            title="التكلفة لكل عضو"
            description="ما صرفته تشغيلات اليوم من رموز ونداءات. بلا اسم ولا بريد ولا نص."
          >
            {snapshot.members.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا تشغيلات اليوم.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-sm">
                  <caption className="sr-only">تكلفة تشغيلات اليوم لكل عضو</caption>
                  <TableHead
                    labels={['العضو', 'أدوار اليوم', 'رموز', 'نداءات الأدوات', 'نداءات التطبيقات']}
                  />
                  <tbody>
                    {snapshot.members.map((member) => (
                      <tr key={member.userId} className="border-b border-border/40 last:border-b-0">
                        <td dir="ltr" className="p-2 font-mono text-xs">
                          {shortId(member.userId)}
                        </td>
                        <StatCells member={member} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}

      <ConfirmDialog
        open={switchTo !== null}
        title={switchTo ? 'إيقاف التشغيلات المجدولة؟' : 'استئناف التشغيلات المجدولة؟'}
        message={
          switchTo
            ? 'لن تُؤخذ مهام جديدة في هذا النشر حتى تُستأنف. لن يتغيّر شيء في بيانات الأعضاء.'
            : 'ستُؤخذ المهام المستحقة في الدفعة القادمة.'
        }
        confirmLabel={switchTo ? 'إيقاف الكل' : 'استئناف'}
        cancelLabel="إلغاء"
        isConfirming={busy}
        onConfirm={() => void applySwitch()}
        onCancel={() => setSwitchTo(null)}
      />
      <ConfirmDialog
        open={revokeTarget !== null}
        title="إلغاء هذا الإذن؟"
        message="سيعود العمل إلى بطاقة التأكيد في كل مرة. لا يمكن استعادة الإذن إلا بطلب جديد من العضو."
        confirmLabel="إلغاء الإذن"
        cancelLabel="تراجع"
        isConfirming={busy}
        onConfirm={() => void applyRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}

/** Four numbers in one row, so a screen reader still hears each column. */
function StatCells({ member }: { member: AgentConsoleSnapshot['members'][number] }) {
  return (
    <>
      <td dir="ltr" className="p-2 font-digits tabular-nums">
        {member.turnsToday}
      </td>
      <td dir="ltr" className="p-2 font-digits tabular-nums">
        {member.tokens}
      </td>
      <td dir="ltr" className="p-2 font-digits tabular-nums">
        {member.toolCalls}
      </td>
      <td dir="ltr" className="p-2 font-digits tabular-nums">
        {member.remoteCalls}
      </td>
    </>
  );
}
