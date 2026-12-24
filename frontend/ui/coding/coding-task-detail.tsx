'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { CodingFailureCode } from '@/shared/contracts/coding-agent';
import { fileViewerTextFits } from '@/shared/contracts/file-viewer';
import { decideCodingStep, getCodingTask, type CodingTaskWithUsage } from '@/frontend/api/coding';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { ViewerTextLink } from '@/frontend/ui/viewer/viewer-launcher';
import { codingTaskScope } from './coding-screen-scope';
import {
  CODING_FAILURE_LABELS,
  CODING_MODE_LABELS,
  CODING_STEP_KIND_LABELS,
  CODING_STEP_STATUS_LABELS,
  formatCodingCount,
  formatCodingDate,
  isCodingTaskActive,
} from './coding-labels';
import { CodingStatusLabel } from './coding-status-label';

const POLL_MS = 5_000;

/**
 * The detail view is the review desk (ADR-0219): a proposed step is read as a
 * diff and only a person turns it into an edit. While the runner can still move
 * the task, this view pulls its own state every 5 seconds and stops on unmount.
 *
 * The task itself is a member read through `useCachedRead` (ADR-0268): the
 * screen paints the copy the device has and the poll is the refresh that
 * follows, so a revisit after a route change or a reopen starts from the last
 * state the member saw rather than a sentence that says it is loading.
 */
export function CodingTaskDetail({ taskId }: { taskId: string }) {
  const { identity } = useLocalIdentity();
  useScreenScope(codingTaskScope(taskId));
  const taskRead = useCachedRead<CodingTaskWithUsage>({
    identity,
    key: `coding:task:${taskId}`,
    read: () => getCodingTask(taskId),
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyStepId, setBusyStepId] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await taskRead.refresh();
    } finally {
      inFlight.current = false;
    }
  }, [taskRead]);

  const task = taskRead.data;
  const active = task ? isCodingTaskActive(task.status) : false;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

  const decide = async (stepId: string, decision: 'approve' | 'reject') => {
    setBusyStepId(stepId);
    setActionError(null);
    try {
      const result = await decideCodingStep(taskId, stepId, decision);
      if (!result.success) throw new Error(result.error ?? 'تعذّر تسجيل القرار.');
      await load();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'تعذّر تسجيل القرار.');
    } finally {
      setBusyStepId(null);
    }
  };

  if (taskRead.isLoading)
    return <p className="text-sm text-muted-foreground">جاري تحميل المهمة...</p>;
  if (!task)
    return (
      <p className="text-sm text-destructive">{taskRead.error?.message || 'تعذّر تحميل المهمة.'}</p>
    );

  return (
    <div className="flex flex-col gap-4">
      <a href="/coding" className="w-fit text-sm text-primary underline">
        العودة إلى المهام
      </a>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">{task.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {CODING_MODE_LABELS[task.mode]} · أُنشئت في {formatCodingDate(task.createdAt)}
          </p>
        </div>
        <CodingStatusLabel status={task.status} />
      </div>

      <section className="rounded-xl border border-border/70 bg-muted/40 p-3 text-sm">
        <h3 className="font-bold">التعليمات</h3>
        <p className="mt-1 whitespace-pre-wrap leading-relaxed text-foreground">
          {task.instruction}
        </p>
      </section>

      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="rounded-xl border border-border/70 p-3">
          <dt className="text-xs text-muted-foreground">الفرع</dt>
          <dd className="font-bold text-foreground">{task.branch ?? '—'}</dd>
        </div>
        <div className="rounded-xl border border-border/70 p-3">
          <dt className="text-xs text-muted-foreground">طلب الدمج</dt>
          <dd className="font-bold">
            {task.pullRequestUrl ? (
              <a
                href={task.pullRequestUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline"
              >
                افتح طلب الدمج
              </a>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </dd>
        </div>
      </dl>

      {task.repos.length > 1 && (
        <section className="rounded-xl border border-border/70 p-3">
          <h3 className="text-sm font-bold">المستودعات</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {task.repos.map((repo) => (
              <li
                key={repo.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div>
                  <p className="font-bold text-foreground">{repo.fullName}</p>
                  <p className="text-xs text-muted-foreground">
                    {repo.branch ?? '—'} ·{' '}
                    {repo.status === 'completed'
                      ? 'تم'
                      : repo.status === 'failed'
                        ? 'توقف'
                        : 'جاري'}
                  </p>
                </div>
                {repo.pullRequestUrl ? (
                  <a
                    href={repo.pullRequestUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline"
                  >
                    طلب الدمج
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">—</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {task.summary && <p className="text-sm leading-relaxed text-foreground">{task.summary}</p>}
      {(task.inputTokens != null || task.outputTokens != null) && (
        <p className="text-sm text-muted-foreground">
          الرموز المستخدمة في المهمة: {formatCodingCount(task.inputTokens)} /{' '}
          {formatCodingCount(task.outputTokens)}
        </p>
      )}
      {actionError && <p className="text-sm text-destructive">{actionError}</p>}
      {task.failureCode && (
        <p className="text-sm font-bold text-destructive">
          سبب التوقف:{' '}
          {CODING_FAILURE_LABELS[task.failureCode as CodingFailureCode] ?? 'تعذّر إتمام المهمة.'}
        </p>
      )}

      <section>
        <h3 className="mb-2 text-base font-bold text-foreground">خطوات التنفيذ</h3>
        {task.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">لا توجد خطوات بعد.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {task.steps.map((step) => (
              <li key={step.id} className="rounded-xl border border-border/70 bg-card/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-foreground">
                    {CODING_STEP_KIND_LABELS[step.kind]}
                    {step.repo ? ` · ${step.repo}` : ''}: {step.summary}
                  </p>
                  <span className="text-xs text-muted-foreground">
                    {CODING_STEP_STATUS_LABELS[step.status]}
                  </span>
                </div>
                {(step.inputTokens != null || step.outputTokens != null) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    الرموز المستخدمة: {formatCodingCount(step.inputTokens)} /{' '}
                    {formatCodingCount(step.outputTokens)}
                  </p>
                )}
                {step.model && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {step.model}
                    {step.latencyMs != null ? ` · ${formatCodingCount(step.latencyMs)} ms` : ''}
                    {step.costUsd != null ? ` · $${step.costUsd.toFixed(4)}` : ''}
                  </p>
                )}
                {step.diff &&
                  (step.status === 'proposed' ||
                    step.kind === 'review' ||
                    step.kind === 'reviewer') && (
                    <>
                      {fileViewerTextFits(step.diff) ? (
                        <ViewerTextLink
                          text={step.diff}
                          fileName="step.patch"
                          mimeType="text/x-diff"
                          dataVisual="coding-diff"
                          className="mt-2 block w-full rounded-lg bg-muted text-start hover:bg-muted/70"
                        >
                          <span
                            dir="ltr"
                            className="block max-h-96 overflow-auto whitespace-pre rounded-lg p-3 font-mono text-xs"
                          >
                            {step.diff}
                          </span>
                        </ViewerTextLink>
                      ) : (
                        <pre
                          className="mt-2 max-h-96 overflow-auto rounded-lg bg-muted p-3 text-start text-xs"
                          dir="ltr"
                        >
                          {step.diff}
                        </pre>
                      )}
                      {step.status === 'proposed' && (
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            disabled={busyStepId === step.id}
                            onClick={() => void decide(step.id, 'approve')}
                            className="rounded-lg bg-primary px-3 py-1 text-xs font-bold text-primary-foreground disabled:opacity-60"
                          >
                            موافقة
                          </button>
                          <button
                            type="button"
                            disabled={busyStepId === step.id}
                            onClick={() => void decide(step.id, 'reject')}
                            className="rounded-lg border border-border/70 px-3 py-1 text-xs font-bold text-muted-foreground disabled:opacity-60"
                          >
                            رفض
                          </button>
                        </div>
                      )}
                    </>
                  )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
