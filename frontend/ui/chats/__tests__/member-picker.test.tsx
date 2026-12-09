import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import type { ChatPeer } from '@/shared/contracts/chat';

const api = vi.hoisted(() => ({ searchChatMembers: vi.fn() }));

vi.mock('@/frontend/api/chats', () => ({ searchChatMembers: api.searchChatMembers }));

// The avatar is not what is under test: the directory's answer is.
vi.mock('@/frontend/ui/shared/member-avatar', () => ({
  MemberAvatar: () => <span data-testid="member-avatar" />,
}));

import { MemberPicker, type MemberPickerCopy } from '@/frontend/ui/chats/member-picker';

const COPY: MemberPickerCopy = {
  searchPlaceholder: 'ابحث عن عضو',
  searchLabel: 'البحث عن عضو',
  closeSearch: 'إغلاق البحث',
  searching: 'جاري البحث...',
  noResults: 'لا نتائج',
};

function peer(id: string, name: string): ChatPeer {
  return { id, username: name.toLowerCase(), name, verified: true } as ChatPeer;
}

const SA = peer('u-sa', 'Sa');
const SARA = peer('u-sara', 'Sara');

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** The nth call the picker made, with its options bag narrowed for the reads below. */
function callAt(index: number): [string, { signal?: AbortSignal } | undefined] {
  const call = api.searchChatMembers.mock.calls[index];
  if (!call) throw new Error(`no directory call at ${index}`);
  return call as [string, { signal?: AbortSignal } | undefined];
}

/**
 * #2303: the picker used to ask the directory on every keystroke, and an answer
 * from an older word could land last and replace the rows for the current one.
 */
describe('MemberPicker search', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.searchChatMembers.mockReset().mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends nothing until the term has been still for 250 ms', async () => {
    render(<MemberPicker copy={COPY} />);
    const field = screen.getByRole('textbox');

    fireEvent.change(field, { target: { value: 'sa' } });
    fireEvent.change(field, { target: { value: 'sal' } });
    fireEvent.change(field, { target: { value: 'sara' } });

    expect(api.searchChatMembers).not.toHaveBeenCalled();

    await wait(249);
    expect(api.searchChatMembers).not.toHaveBeenCalled();

    await wait(1);
    expect(api.searchChatMembers).toHaveBeenCalledTimes(1);
    expect(callAt(0)[0]).toBe('sara');
  });

  it('asks nothing for a term too short to search', async () => {
    render(<MemberPicker copy={COPY} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 's' } });
    await wait(1000);

    expect(api.searchChatMembers).not.toHaveBeenCalled();
  });

  it('aborts the read it replaced', async () => {
    api.searchChatMembers
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementationOnce(() => new Promise(() => {}));

    render(<MemberPicker copy={COPY} />);
    const field = screen.getByRole('textbox');

    fireEvent.change(field, { target: { value: 'sa' } });
    await wait(250);
    const first = callAt(0)[1]?.signal as AbortSignal;
    expect(first.aborted).toBe(false);

    fireEvent.change(field, { target: { value: 'sara' } });
    await wait(250);

    expect(first.aborted).toBe(true);
  });

  it('never lets an older answer replace the rows of the current term', async () => {
    let resolveFirst: (rows: ChatPeer[]) => void = () => {};
    let resolveSecond: (rows: ChatPeer[]) => void = () => {};
    api.searchChatMembers
      .mockImplementationOnce(() => new Promise<ChatPeer[]>((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(
        () => new Promise<ChatPeer[]>((resolve) => (resolveSecond = resolve))
      );

    render(<MemberPicker copy={COPY} />);
    const field = screen.getByRole('textbox');

    fireEvent.change(field, { target: { value: 'sa' } });
    await wait(250);
    fireEvent.change(field, { target: { value: 'sara' } });
    await wait(250);
    expect(api.searchChatMembers).toHaveBeenCalledTimes(2);

    await act(async () => resolveSecond([SARA]));
    expect(screen.getByText('Sara')).toBeInTheDocument();

    // The first request already resolved before its abort could land — the term
    // it answers is what keeps it off the screen.
    await act(async () => resolveFirst([SA]));

    expect(screen.queryByText('Sa')).toBeNull();
    expect(screen.getByText('Sara')).toBeInTheDocument();
  });

  it('says it is searching while the term waits, and stops when the rows land', async () => {
    api.searchChatMembers.mockResolvedValue([SARA]);

    render(<MemberPicker copy={COPY} />);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'sara' } });
    expect(screen.getByText(COPY.searching)).toBeInTheDocument();

    await wait(250);
    expect(screen.queryByText(COPY.searching)).toBeNull();
    expect(screen.getByText('Sara')).toBeInTheDocument();
  });

  it('aborts the read it owns when the picker closes', async () => {
    api.searchChatMembers.mockImplementation(() => new Promise(() => {}));

    const view = render(<MemberPicker copy={COPY} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'sara' } });
    await wait(250);

    const signal = callAt(0)[1]?.signal as AbortSignal;
    expect(signal.aborted).toBe(false);

    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});
