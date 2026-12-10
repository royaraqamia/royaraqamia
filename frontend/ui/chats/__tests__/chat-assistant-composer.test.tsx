import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const shrink = vi.hoisted(() => ({ shrinkChatImage: vi.fn() }));
vi.mock('@/frontend/ui/chats/image-downscale', () => shrink);

import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { ATTACHMENT_REFUSALS } from '@/frontend/ui/chats/attachment-quota';
import type { ChatAttachmentQuota } from '@/shared/contracts/chat';

const QUOTA: ChatAttachmentQuota = {
  fileBytes: 10 * 1024 * 1024,
  today: { usedBytes: 0, limitBytes: 100 * 1024 * 1024 },
  total: { usedBytes: 0, limitBytes: 200 * 1024 * 1024 },
  project: { usedBytes: 0, limitBytes: 500 * 1024 * 1024 },
};

const ASSISTANT = {
  available: true,
  allowance: {
    plan: 'pro' as const,
    member: { used: 1, cap: 40 },
    project: { used: 2, limit: 200 },
    resetsAt: '2026-11-09T00:00:00.000Z',
    apps: { used: 0, cap: 0, connected: 0 },
    coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
  },
  isStreaming: false,
  phase: null,
  streamingText: '',
  interrupted: '',
  toolsUsed: [],
  sources: [],
  pending: null,
  pendingUrl: vi.fn(async () => null),
  retryPending: vi.fn(),
  stop: vi.fn(),
  dismissPending: vi.fn(),
  error: null,
  ask: vi.fn(async () => true),
  refresh: vi.fn(async () => undefined),
};

function pick(container: HTMLElement, files: File[]) {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error('the composer has no file input');
  fireEvent.change(input, { target: { files } });
}

const image = (index: number) =>
  new File([new Uint8Array(16)], `shot-${index}.png`, { type: 'image/png' });

/**
 * The composer's half of ADR-0139: a picture is shrunk before it is staged, and
 * a fourth one is refused with a sentence before anything is decoded or
 * uploaded.
 */
describe('AssistantComposer pictures', () => {
  beforeEach(() => {
    toast.error.mockReset();
    toast.info.mockReset();
    shrink.shrinkChatImage.mockReset();
    shrink.shrinkChatImage.mockImplementation(async (file: File) => file);
  });

  it('shrinks every picked picture before staging it', async () => {
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    const first = image(1);
    const second = image(2);
    pick(container, [first, second]);

    await waitFor(() => expect(shrink.shrinkChatImage).toHaveBeenCalledTimes(2));
    expect(shrink.shrinkChatImage).toHaveBeenCalledWith(first);
    expect(shrink.shrinkChatImage).toHaveBeenCalledWith(second);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'فتح shot-1.png' })).toBeInTheDocument()
    );
    expect(screen.getByRole('button', { name: 'فتح shot-2.png' })).toBeInTheDocument();
  });

  it('refuses a fourth picture without decoding or uploading it', async () => {
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    pick(container, [image(1), image(2), image(3)]);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'فتح shot-3.png' })).toBeInTheDocument()
    );

    pick(container, [image(4)]);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(ATTACHMENT_REFUSALS.tooManyImages, {
        id: 'assistant-composer-attachment',
      })
    );
    // Three decodes, not four: the refusal happens before the work.
    expect(shrink.shrinkChatImage).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('button', { name: 'فتح shot-4.png' })).toBeNull();
  });
});

/**
 * The panel opens a thread that stages nothing most of the time, so its meters
 * arrive with the pick, not with the screen (#2325) — and the pick is still
 * refused by them, with the limit the server named.
 */
describe('AssistantComposer meters on demand', () => {
  beforeEach(() => {
    toast.error.mockReset();
    shrink.shrinkChatImage.mockReset();
    shrink.shrinkChatImage.mockImplementation(async (file: File) => file);
  });

  it('asks for the meters only when a file is picked', async () => {
    const onNeedQuota = vi.fn(async () => QUOTA);
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={null}
        onNeedQuota={onNeedQuota}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    expect(onNeedQuota).not.toHaveBeenCalled();

    pick(container, [image(1)]);

    await waitFor(() => expect(onNeedQuota).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'فتح shot-1.png' })).toBeInTheDocument()
    );
  });

  it('refuses a file over the limit the meters name', async () => {
    const tight = { ...QUOTA, fileBytes: 8 };
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={null}
        onNeedQuota={vi.fn(async () => tight)}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    pick(container, [new File([new Uint8Array(16)], 'big.pdf', { type: 'application/pdf' })]);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(ATTACHMENT_REFUSALS.tooLarge(8), {
        id: 'assistant-composer-attachment',
      })
    );
  });
});

/**
 * While the answer runs the field stays live: an empty row offers stop, and the
 * first keystroke turns that same slot back into send (ChatGPT/Claude/Gemini).
 */
describe('AssistantComposer while an answer streams', () => {
  it('offers stop while the field is empty and send once there is a question', () => {
    const { rerender } = render(
      <AssistantComposer
        assistant={{ ...ASSISTANT, isStreaming: true }}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    expect(screen.getByRole('button', { name: 'إيقاف الرد' })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('contenteditable', 'true');

    rerender(
      <AssistantComposer
        assistant={{ ...ASSISTANT, isStreaming: true }}
        quota={QUOTA}
        draft="سؤال تالٍ"
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    expect(screen.queryByRole('button', { name: 'إيقاف الرد' })).toBeNull();
    expect(screen.getByRole('button', { name: 'إرسال السؤال' })).toBeInTheDocument();
  });
});

/**
 * The composer only promises what it can do: the app and coding counts live in
 * the surfaces that own them, not under the question field.
 */
describe('AssistantComposer quota meters', () => {
  it('does not draw the app or coding meter, even when counts are available', () => {
    const { container } = render(
      <AssistantComposer
        assistant={{
          ...ASSISTANT,
          allowance: {
            ...ASSISTANT.allowance,
            apps: { used: 3, cap: 5, connected: 2 },
            coding: { used: 1, cap: 3, connected: true, runnerMinutes: 15 },
          },
        }}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    expect(container.querySelector('[data-assistant-app-meter]')).toBeNull();
    expect(container.querySelector('[data-assistant-coding-meter]')).toBeNull();
    expect(screen.queryByText(/مهام البرمجة/)).toBeNull();
    expect(screen.queryByText(/تطبيقات:/)).toBeNull();
  });
});
