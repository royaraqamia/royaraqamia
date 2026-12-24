'use client';

import { useCallback, useState } from 'react';

import { deleteCodingTask, getCodingTasks, type CodingTaskWithUsage } from '@/frontend/api/coding';
import { useCachedRead } from '@/frontend/state/cached-read';
import { useLocalIdentity } from '@/frontend/state/use-local-identity';
import { useScreenScope } from '@/frontend/state/use-screen-scope';
import { formatCodingDate, isCodingTaskActive, CODING_MODE_LABELS } from './coding-labels';
import { codingTasksScope } from './coding-screen-scope';
import { CodingStatusLabel } from './coding-status-label';

interface TaskPage {
  tasks: CodingTaskWithUsage[];
  nextCursor: string | null;
}

const EMPTY_PAGE: TaskPage = { tasks: [], nextCursor: null };

/**
 * The task list is one cursor at a time: a page step keeps the opaque cursor the
 * server gave, so a task created while the member reads is not skipped or read
 * twice. Cancellation is a local state move after the server accepts it.
 *
 * The list is a member read, so it goes through `useCachedRead` (ADR-0268): a
 * revisit paints the rows the device already has, and the skeleton is reserved
 * for a device with no copy at all. `staleAfterMs` keeps a quick return from
 * shrinking the pages the member loaded — a refresh replaces the copy with the
 * server's first page, so within that window the first paint is what they had.
 */
export function CodingTaskList() {
  const { identity } = useLocalIdentity();
  useScreenScope(codingTasksScope());
  const tasks = useCachedRead<TaskPage>({
    identity,
    key: 'coding:tasks',
    read: () => getCodingTasks(),
    staleAfterMs: 60_000,
    revalidateOn: ['mount', 'focus'],
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const page = tasks.data ?? EMPTY_PAGE;
  const rows = page.tasks;

  const loadMore = useCallback(async () => {
    const cursor = tasks.data?.nextCursor ?? null;
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setActionError(null);
    try {
      const next = await getCodingTasks(cursor);
      tasks.setData((current) => {
        const seen = new Set(current.tasks.map((task) => task.id));
        return {
          tasks: [...current.tasks, ...next.tasks.filter((task) => !seen.has(task.id))],
          nextCursor: next.nextCursor,
        };
      });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'تعذّر تحميل المزيد.');
    } finally {
      setLoadingMore(false);
    }
  }, [tasks, loadingMore]);

  const cancel = useCallback(
    async (id: string) => {
      setBusyId(id);
      setActionError(null);
      try {
        const result = await deleteCodingTask(id);
        if (!result.success) throw new Error(result.error ?? 'تعذّر إلغاء المهمة.');
        tasks.setData((current) => ({
          ...current,
          tasks: current.tasks.map((task) =>
            task.id === id ? { ...task, status: 'cancelled' } : task
          ),
        }));
      } catch (cause) {
        setActionError(cause instanceof Error ? cause.message : 'تعذّر إلغاء المهمة.');
      } finally {
        setBusyId(null);
      }
    },
    [tasks]
  );

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/70 p-4">
      <h2 className="text-lg font-bold text-foreground">مهامي</h2>
      {tasks.failed && (
        <p className="text-sm text-destructive" role="alert">
          {tasks.error?.message || 'تعذّر تحميل المهام.'}
        </p>
      )}
      {actionError && <p className="text-sm text-destructive">{actionError}</p>}

      {tasks.isLoading ? (
        <p className="text-sm text-muted-foreground">جاري تحميل المهام...</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">لا توجد مهام بعد.</p>
      ) : (
        <div
          className="overflow-x-auto"
          aria-busy={tasks.isRefreshing || undefined}
          data-refreshing={tasks.isRefreshing || undefined}
        >
          <table className="w-full text-start text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2 text-start font-bold">
                  المهمة
                </th>
                <th scope="col" className="px-2 py-2 text-start font-bold">
                  الحالة
                </th>
                <th scope="col" className="px-2 py-2 text-start font-bold">
                  التاريخ
                </th>
                <th scope="col" className="px-2 py-2 text-start font-bold">
                  طلب الدمج
                </th>
                <th scope="col" className="px-2 py-2 text-start font-bold">
                  إجراء
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((task) => (
                <tr key={task.id} className="border-t border-border/60">
                  <td className="px-2 py-2">
                    <a
                      href={`/coding/${encodeURIComponent(task.id)}`}
                      className="font-bold underline"
                    >
                      {task.title}
                    </a>
                    <span className="ms-2 text-xs text-muted-foreground">
                      {CODING_MODE_LABELS[task.mode]}
                    </span>
                  </td>
                  <td className="px-2 py-2">
                    <CodingStatusLabel status={task.status} />
                  </td>
                  <td className="px-2 py-2 text-muted-foreground">
                    {formatCodingDate(task.createdAt)}
                  </td>
                  <td className="px-2 py-2">
                    {task.pullRequestUrl ? (
                      <a
                        href={task.pullRequestUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary underline"
                      >
                        طلب الدمج
                      </a>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {isCodingTaskActive(task.status) && (
                      <button
                        type="button"
                        onClick={() => void cancel(task.id)}
                        disabled={busyId === task.id}
                        className="rounded-lg border border-border/70 px-2 py-1 text-xs font-bold text-muted-foreground disabled:opacity-60"
                      >
                        إلغاء
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {page.nextCursor && (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={loadingMore}
          className="w-fit rounded-lg border border-border/70 px-3 py-1.5 text-xs font-bold text-foreground disabled:opacity-60"
        >
          {loadingMore ? 'جاري التحميل...' : 'تحميل المزيد'}
        </button>
      )}
    </section>
  );
}
