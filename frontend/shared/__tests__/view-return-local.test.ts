import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearViewRecords,
  consumeTabReturn,
  markTabReturn,
  readView,
  readViewRecords,
  resetTabReturn,
  TAB_RETURN_MARK_TTL_MS,
  VIEW_RETURN_MAX_AGE_MS,
  VIEW_RETURN_MAX_RECORDS,
  writeView,
} from '@/frontend/shared/view-return-local';

/** Where a tab was left, on this device (ADR-0270, #2401). */
describe('the recorded view of a destination', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetTabReturn();
  });

  it('round-trips an offset', () => {
    writeView('/chats', 812);
    expect(readView('/chats')).toBe(812);
  });

  it('answers null for a destination nobody scrolled', () => {
    expect(readView('/account')).toBeNull();
  });

  it('drops a record that is not a position', () => {
    writeView('/chats', Number.NaN);
    writeView('/chats', -40);
    expect(readView('/chats')).toBeNull();
  });

  it('rounds a fractional offset', () => {
    writeView('/community', 512.6);
    expect(readView('/community')).toBe(513);
  });

  it('reads a malformed store as nothing recorded', () => {
    window.localStorage.setItem('royaraqamia:view-return:v1', '{not json');
    expect(readViewRecords()).toEqual({});

    window.localStorage.setItem('royaraqamia:view-return:v1', '[812]');
    expect(readView('/chats')).toBeNull();
  });

  it('expires a record older than the window', () => {
    const now = 1_800_000_000_000;
    writeView('/chats', 400, now - VIEW_RETURN_MAX_AGE_MS - 1);

    expect(readView('/chats', now)).toBeNull();
    expect(readView('/chats', now - VIEW_RETURN_MAX_AGE_MS + 1)).toBe(400);
  });

  it('keeps the most recent destinations and drops the oldest', () => {
    const now = 1_800_000_000_000;
    for (let index = 0; index < VIEW_RETURN_MAX_RECORDS + 2; index += 1) {
      writeView(`/destination-${index}`, index * 100, now + index);
    }

    const records = readViewRecords(now + VIEW_RETURN_MAX_RECORDS);
    expect(Object.keys(records)).toHaveLength(VIEW_RETURN_MAX_RECORDS);
    expect(records['/destination-0']).toBeUndefined();
    expect(records['/destination-1']).toBeUndefined();
    expect(records[`/destination-${VIEW_RETURN_MAX_RECORDS + 1}`]).toEqual({
      y: (VIEW_RETURN_MAX_RECORDS + 1) * 100,
      at: now + VIEW_RETURN_MAX_RECORDS + 1,
    });
  });

  it('clears the store', () => {
    writeView('/chats', 400);
    clearViewRecords();
    expect(readView('/chats')).toBeNull();
  });
});

/** The bar's note that this arrival is a tab return (ADR-0270). */
describe('the tab return mark', () => {
  beforeEach(() => {
    resetTabReturn();
  });

  it('answers true once, for the destination it names', () => {
    markTabReturn('/chats');

    expect(consumeTabReturn('/chats')).toBe(true);
    expect(consumeTabReturn('/chats')).toBe(false);
  });

  it('is not a return for another destination', () => {
    markTabReturn('/chats');
    expect(consumeTabReturn('/account')).toBe(false);
  });

  it('expires when the navigation never landed', () => {
    const now = 1_800_000_000_000;
    markTabReturn('/chats', now);

    expect(consumeTabReturn('/chats', now + TAB_RETURN_MARK_TTL_MS + 1)).toBe(false);
  });

  it('is consumed by a cold visit even with no note', () => {
    expect(consumeTabReturn('/chats')).toBe(false);
  });
});
