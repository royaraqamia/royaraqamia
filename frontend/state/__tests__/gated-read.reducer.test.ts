import { describe, expect, it } from 'vitest';
import {
  gatedReadInitialState,
  gatedReadReducer,
  isGatedReadBusy,
  type GatedReadAction,
} from '@/frontend/state/gated-read.reducer';

const ROWS = ['سارة'];

/**
 * #1882: the session-unknown render must not be readable as "the read found
 * nothing". `loadSkipped` used to settle the list for a guest while the session
 * was still unknown; there is no such action now, and no non-success action may
 * reach the state from which a view draws its empty copy.
 */
describe('gatedReadReducer', () => {
  it('starts idle, busy and without rows', () => {
    const state = gatedReadInitialState<string[]>();

    expect(state).toEqual({ status: 'idle', data: null, error: null });
    expect(state.status).not.toBe('ready');
    expect(isGatedReadBusy(state)).toBe(true);
  });

  it('reaches ready only from a response', () => {
    const started = gatedReadReducer(gatedReadInitialState<string[]>(), {
      type: 'readStarted',
    });

    expect(started).toEqual({ status: 'loading', data: null, error: null });
    expect(isGatedReadBusy(started)).toBe(true);

    const settled = gatedReadReducer(started, { type: 'readSucceeded', data: ROWS });
    expect(settled).toEqual({ status: 'ready', data: ROWS, error: null });
    expect(isGatedReadBusy(settled)).toBe(false);
  });

  it('settles as an error without rows when the read fails', () => {
    const state = gatedReadReducer(gatedReadInitialState<string[]>(), {
      type: 'readFailed',
      error: 'تعذّر تحميل القائمة',
    });

    expect(state.status).toBe('error');
    expect(state.error).toBe('تعذّر تحميل القائمة');
    expect(state.data).toBeNull();
    expect(isGatedReadBusy(state)).toBe(false);
  });

  it('cannot settle the session-unknown render with any non-success action', () => {
    const idle = gatedReadInitialState<string[]>();
    const actions: GatedReadAction<string[]>[] = [
      { type: 'readStarted' },
      { type: 'readFailed', error: 'لا يوجد مستخدم' },
      { type: 'dataChanged', data: ROWS },
    ];
    const settled = actions.map((action) => gatedReadReducer(idle, action));

    for (const [index, state] of settled.entries()) {
      expect(state.status, `action ${actions[index]?.type} settled the read`).not.toBe('ready');
    }

    // A still-awaiting read stays busy; a failure settles as an error, never as
    // a ready list from which the empty sentence could be drawn.
    expect(isGatedReadBusy(settled[0]!)).toBe(true);
    expect(isGatedReadBusy(settled[2]!)).toBe(true);
    expect(settled[1]!.status).toBe('error');
  });

  it('lets an action edit a settled list but not invent one', () => {
    const ready = gatedReadReducer(gatedReadInitialState<string[]>(), {
      type: 'readSucceeded',
      data: ROWS,
    });
    const changed = gatedReadReducer(ready, { type: 'dataChanged', data: [] });

    expect(changed.data).toEqual([]);
    expect(changed.status).toBe('ready');
  });
});
