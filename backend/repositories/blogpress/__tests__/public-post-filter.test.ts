import { describe, it, expect, vi } from 'vitest';
import { applyPublicPostFilter } from '@/backend/repositories/blogpress/public-post-filter';

describe('applyPublicPostFilter', () => {
  it('applies the one public-post predicate and bounds published_at to now', () => {
    const calls: string[] = [];
    const builder = {
      eq: vi.fn((column: string, value: unknown) => {
        calls.push(`eq ${column}=${String(value)}`);
        return builder;
      }),
      is: vi.fn((column: string, value: unknown) => {
        calls.push(`is ${column}=${String(value)}`);
        return builder;
      }),
      lte: vi.fn((column: string, value: string) => {
        calls.push(`lte ${column}=${value}`);
        return builder;
      }),
    };

    const before = Date.now();
    const result = applyPublicPostFilter(builder);
    const after = Date.now();

    expect(result).toBe(builder);
    expect(calls.slice(0, 3)).toEqual([
      'eq status=published',
      'eq community_visible=true',
      'is deleted_at=null',
    ]);
    const publishedAt = calls[3];
    expect(publishedAt).toMatch(/^lte published_at=/);
    const stamp = Date.parse(publishedAt!.slice('lte published_at='.length));
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(after);
  });
});
