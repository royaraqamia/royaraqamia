import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearBadgeCounts,
  readBadgeCount,
  writeBadgeCount,
} from '@/frontend/shared/badge-counts-local';

/** The shell badges' last numbers, on this device (ADR-0268, #2404). */
describe('the badge counts', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('reads nothing for an account that never painted a badge', () => {
    expect(readBadgeCount('u-1', 'chat')).toBeNull();
    expect(readBadgeCount('u-1', 'notifications')).toBeNull();
  });

  it('records one badge without losing the other', () => {
    writeBadgeCount('u-1', 'chat', 3);
    writeBadgeCount('u-1', 'notifications', 2);

    expect(readBadgeCount('u-1', 'chat')).toBe(3);
    expect(readBadgeCount('u-1', 'notifications')).toBe(2);
  });

  it('keeps each account’s numbers apart', () => {
    writeBadgeCount('u-1', 'chat', 3);
    writeBadgeCount('u-2', 'chat', 1);

    expect(readBadgeCount('u-1', 'chat')).toBe(3);
    expect(readBadgeCount('u-2', 'chat')).toBe(1);
  });

  it('refuses a negative count and truncates a fractional one', () => {
    writeBadgeCount('u-1', 'chat', -1);
    expect(readBadgeCount('u-1', 'chat')).toBeNull();

    writeBadgeCount('u-1', 'chat', 1.5);
    expect(readBadgeCount('u-1', 'chat')).toBe(1);
  });

  it('answers null for a copy that is not a count', () => {
    window.localStorage.setItem('royaraqamia:badge-counts:v1:u-1:chat', 'not-a-number');
    expect(readBadgeCount('u-1', 'chat')).toBeNull();
  });

  it('removes the account’s numbers on sign-out', () => {
    writeBadgeCount('u-1', 'chat', 3);
    writeBadgeCount('u-1', 'notifications', 1);
    clearBadgeCounts('u-1');

    expect(readBadgeCount('u-1', 'chat')).toBeNull();
    expect(readBadgeCount('u-1', 'notifications')).toBeNull();
  });

  it('does nothing for a guest who has no entry', () => {
    expect(() => clearBadgeCounts(null)).not.toThrow();
  });
});
