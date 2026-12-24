import type { ScreenScope } from '@/frontend/state/screen-scopes';

/**
 * What the coding screens register while they draw (ADR-0181).
 *
 * A task's instruction and diff are exposed through نور's coding tools rather
 * than copied into the screen snapshot, so the scopes name only the task in
 * hand. The list is the task workspace screen; the detail is one task's review
 * desk.
 */
export function codingTasksScope(): ScreenScope {
  return { id: 'coding.tasks', kind: 'screen' };
}

export function codingTaskScope(taskId: string): ScreenScope {
  return {
    id: 'coding.task',
    kind: 'screen',
    focus: taskId ? { kind: 'task', id: taskId } : null,
  };
}
