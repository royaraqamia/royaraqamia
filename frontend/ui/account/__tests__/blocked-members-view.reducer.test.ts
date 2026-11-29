import { describe, expect, it } from 'vitest';
import {
  blockedMembersInitialState,
  blockedMembersReducer,
} from '@/frontend/ui/account/blocked-members-view.reducer';

describe('blockedMembersReducer', () => {
  it('starts with no row in flight and no failure', () => {
    expect(blockedMembersInitialState()).toEqual({ actionError: null, lifting: null });
  });

  it('waits on one row and clears a previous action failure when it succeeds', () => {
    const failed = blockedMembersReducer(blockedMembersInitialState(), {
      type: 'unblockFailed',
      error: 'قديم',
    });
    const lifting = blockedMembersReducer(failed, { type: 'unblockStarted', id: 'user-3' });

    expect(lifting.lifting).toBe('user-3');

    const state = blockedMembersReducer(lifting, { type: 'unblockSucceeded' });

    expect(state.actionError).toBeNull();
    expect(state.lifting).toBeNull();
  });

  it('keeps the failure message and stops waiting when the server refuses', () => {
    const lifting = blockedMembersReducer(blockedMembersInitialState(), {
      type: 'unblockStarted',
      id: 'user-2',
    });
    const state = blockedMembersReducer(lifting, {
      type: 'unblockFailed',
      error: 'الخدمة غير متاحة',
    });

    expect(state.actionError).toBe('الخدمة غير متاحة');
    expect(state.lifting).toBeNull();
  });
});
