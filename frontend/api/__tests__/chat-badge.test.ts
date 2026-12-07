import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock('@/frontend/transport/http', () => ({ request: mocks.request }));

import { getChatUnreadTotals } from '../chat-badge';

describe('getChatUnreadTotals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the aggregate endpoint without the list, and never from a cache', async () => {
    mocks.request.mockResolvedValue({ count: 9, conversations: 3 });

    await expect(getChatUnreadTotals()).resolves.toEqual({ messages: 9, conversations: 3 });
    expect(mocks.request).toHaveBeenCalledWith('/api/chats/unread-count', { cache: 'no-store' });
  });

  it('answers zero for a body that predates the conversation count', async () => {
    mocks.request.mockResolvedValue({});

    await expect(getChatUnreadTotals()).resolves.toEqual({ messages: 0, conversations: 0 });
  });
});
