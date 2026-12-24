import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { ChatAttachmentQuota } from '@/shared/contracts/chat';

const mocks = vi.hoisted(() => ({
  toast: { info: vi.fn(), error: vi.fn() },
  shrinkChatImage: vi.fn(async (file: File) => file),
  upload: vi.fn(),
  uploadBlob: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/frontend/ui/chats/image-downscale', () => ({
  shrinkChatImage: mocks.shrinkChatImage,
}));
vi.mock('@/frontend/transport/supabase/chat-attachments', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/frontend/transport/supabase/chat-attachments')>();
  return {
    ...actual,
    uploadChatAttachment: mocks.upload,
    uploadChatAttachmentBlob: mocks.uploadBlob,
  };
});
vi.mock('@/frontend/ui/chats/chat-field', () => ({
  CHAT_FIELD_MAX: 4000,
  ChatField: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

import { ChatStagedFiles } from '@/frontend/ui/chats/chat-attach-control';
import { ChatComposer } from '@/frontend/ui/chats/chat-composer';
import { AssistantComposer } from '@/frontend/ui/chats/chat-assistant-composer';
import { stageFiles } from '@/frontend/ui/chats/attachment-quota';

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
  error: null,
  stop: vi.fn(),
};

const FIELD_LABELS = {
  toolbar: 'تنسيق',
  bold: 'عريض',
  italic: 'مائل',
  underline: 'تسطير',
  strike: 'يتوسطه خط',
  code: 'كود',
  link: 'رابط',
  linkPrompt: 'عنوان',
  emoji: {
    open: 'رموز',
    keyboard: 'لوحة المفاتيح',
    search: 'بحث',
    noResults: 'لا نتائج',
    recent: 'الأخيرة',
    categories: {
      smileys: 'وجوه',
      gestures: 'إيماءات',
      animals: 'حيوانات',
      food: 'طعام',
      activity: 'أنشطة',
      travel: 'سفر',
      objects: 'أشياء',
      symbols: 'رموز',
      hearts: 'قلوب',
    },
  },
};

const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
let sequence = 0;
const create = vi.fn(() => `blob:staged-${++sequence}`);
const revoke = vi.fn();

function restore(property: string, original: PropertyDescriptor | undefined) {
  if (original) Object.defineProperty(URL, property, original);
  else Reflect.deleteProperty(URL, property);
}

beforeEach(() => {
  sequence = 0;
  create.mockClear();
  revoke.mockClear();
  mocks.fetch.mockReset();
  mocks.upload.mockClear();
  mocks.uploadBlob.mockClear();
  mocks.shrinkChatImage.mockReset();
  mocks.shrinkChatImage.mockImplementation(async (file: File) => file);
  mocks.toast.error.mockReset();
  mocks.toast.info.mockReset();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: create,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: revoke,
  });
  vi.stubGlobal('fetch', mocks.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  restore('createObjectURL', originalCreate);
  restore('revokeObjectURL', originalRevoke);
});

const image = (name: string) => new File([new Uint8Array(64)], name, { type: 'image/png' });
const documentFile = (name: string) =>
  new File([new Uint8Array(64)], name, { type: 'application/pdf' });

describe('ChatStagedFiles previews', () => {
  it('paints a raster picture and opens that file in the reader', async () => {
    render(<ChatStagedFiles files={[image('picture.png')]} onRemoveFile={vi.fn()} />);

    const thumbnail = await screen.findByRole('img', { name: 'picture.png' });
    expect(thumbnail).toHaveAttribute('src', 'blob:staged-1');

    fireEvent.click(thumbnail);
    const viewer = await screen.findByRole('dialog', { name: 'picture.png' });
    expect(within(viewer).getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
    const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    expect(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'إزالة picture.png',
      })
    ).toBeInTheDocument();
  });

  it('keeps a script-bearing SVG on the document tile path, never in an img', async () => {
    const svg = new File(['<svg />'], 'icon.svg', { type: 'image/svg+xml' });
    const { container } = render(<ChatStagedFiles files={[svg]} onRemoveFile={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'فتح icon.svg' })).toBeInTheDocument();
    expect(screen.getByText('SVG')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(create).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'فتح icon.svg' }));
    expect(await screen.findByRole('dialog', { name: 'icon.svg' })).toBeInTheDocument();
  });

  it('draws the waveform and duration of a staged clip', () => {
    const clip = new File([new Uint8Array(48_000)], 'note.wav', { type: 'audio/wav' });
    const { container } = render(<ChatStagedFiles files={[clip]} onRemoveFile={vi.fn()} />);

    expect(container.querySelector('[data-chat-waveform]')?.children).toHaveLength(18);
    expect(screen.getByText('0:02')).toBeInTheDocument();
    expect(screen.queryByText('رسالة صوتيَّة')).toBeNull();
  });

  it('draws every type as one fixed square in a single scrolling row', async () => {
    const files = [image('one.png'), documentFile('notes.pdf'), image('three.png')];
    const { container } = render(<ChatStagedFiles files={files} onRemoveFile={vi.fn()} />);

    const row = await screen.findByRole('list');
    expect(row.className).toContain('flex-nowrap');
    expect(row.className).toContain('overflow-x-auto');
    expect(row).toHaveAttribute('data-hidden-start', 'false');
    expect(row).toHaveAttribute('data-hidden-end', 'false');
    expect(within(row).getAllByRole('listitem')).toHaveLength(3);
    expect(container.querySelector('ul')).toBe(row);

    for (const tile of screen.getAllByRole('button', { name: /^فتح / })) {
      expect(tile.className).toContain('size-[72px]');
    }
    // The remove badge is a sibling of the tile, so a tap on it never opens
    // the file, and it carries the copy's own label.
    expect(screen.getByRole('button', { name: 'إزالة notes.pdf' })).toBeInTheDocument();
  });

  it('brings an appended tile into the row', async () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    try {
      const { rerender } = render(
        <ChatStagedFiles files={[image('first.png')]} onRemoveFile={vi.fn()} />
      );
      await screen.findByRole('img', { name: 'first.png' });

      rerender(
        <ChatStagedFiles files={[image('first.png'), image('second.png')]} onRemoveFile={vi.fn()} />
      );
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    } finally {
      if (original) Element.prototype.scrollIntoView = original;
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('walks staged pictures in order with a swipe in the reader', async () => {
    render(
      <ChatStagedFiles files={[image('first.png'), image('second.png')]} onRemoveFile={vi.fn()} />
    );

    fireEvent.click(await screen.findByRole('img', { name: 'first.png' }));
    const viewer = await screen.findByRole('dialog', { name: 'first.png' });
    const stage = within(viewer).getByRole('img', { name: 'first.png' }).parentElement!;

    fireEvent.touchStart(stage, {
      touches: [{ clientX: 100, clientY: 20 }],
      changedTouches: [{ clientX: 100, clientY: 20 }],
    });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 20, clientY: 20 }] });

    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'second.png' })).toBeInTheDocument()
    );
  });

  it('revokes a removed preview and leaves the others painted', async () => {
    const onRemoveFile = vi.fn();
    const files = [image('gone.png'), image('kept.png')];
    const { rerender } = render(<ChatStagedFiles files={files} onRemoveFile={onRemoveFile} />);

    const firstUrl = await screen.findByRole('img', { name: 'gone.png' });
    await screen.findByRole('img', { name: 'kept.png' });
    fireEvent.click(screen.getByRole('button', { name: 'إزالة gone.png' }));
    expect(onRemoveFile).toHaveBeenCalledWith(0);

    rerender(<ChatStagedFiles files={[files[1]!]} onRemoveFile={onRemoveFile} />);
    expect(revoke).toHaveBeenCalledWith(firstUrl.getAttribute('src'));
    expect(screen.getByRole('img', { name: 'kept.png' })).toBeInTheDocument();
  });

  it('opens a restored draft tile through the signed path route', async () => {
    mocks.fetch.mockResolvedValue(
      new Response(JSON.stringify({ success: true, url: 'data:image/png;base64,AAAA' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    render(
      <ChatStagedFiles
        files={[]}
        uploaded={[
          {
            storagePath: 'c-1/uuid/file.png',
            fileName: 'saved.png',
            mimeType: 'image/png',
            byteSize: 64,
          },
        ]}
        onRemoveFile={vi.fn()}
        onRemoveUploaded={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'فتح saved.png' }));
    expect(await screen.findByRole('dialog', { name: 'saved.png' })).toBeInTheDocument();
    expect(mocks.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/chats/media?'),
      expect.anything()
    );
  });

  it('returns the reader URL when the reader closes, but not while it is open', async () => {
    const file = image('picture.png');
    const { unmount } = render(<ChatStagedFiles files={[file]} onRemoveFile={vi.fn()} />);

    fireEvent.click(await screen.findByRole('img', { name: 'picture.png' }));
    const viewer = await screen.findByRole('dialog', { name: 'picture.png' });
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(revoke).not.toHaveBeenCalledWith('blob:staged-2');

    fireEvent.click(within(viewer).getByRole('button', { name: 'إغلاق' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:staged-2'));
    expect(revoke).not.toHaveBeenCalledWith('blob:staged-1');

    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:staged-1');
  });
});

describe('Attaching stays local until send', () => {
  function pick(container: HTMLElement, files: File[]) {
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files },
    });
  }

  it('stages and previews in the assistant composer without an upload or a signed URL', async () => {
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    pick(container, [image('shot.png')]);
    const thumbnail = await screen.findByRole('img', { name: 'shot.png' });
    fireEvent.click(thumbnail);
    expect(await screen.findByRole('dialog', { name: 'shot.png' })).toBeInTheDocument();

    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.uploadBlob).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('stages and previews in the member composer without an upload or a signed URL', async () => {
    function Harness() {
      const [files, setFiles] = useState<File[]>([]);
      return (
        <ChatComposer
          value=""
          onValueChange={() => undefined}
          onSend={() => undefined}
          files={files}
          onAddFiles={(picked) => {
            const staged = stageFiles(files, picked, QUOTA);
            if ('files' in staged) setFiles(staged.files);
          }}
          onRemoveFile={(index) => setFiles(files.filter((_, at) => at !== index))}
          onRecorded={() => undefined}
          disabled={false}
          placeholder="اكتب رسالة"
          ariaLabel="نص الرسالة"
          sendLabel="إرسال"
          sendIcon={<span aria-hidden />}
          fieldLabels={FIELD_LABELS}
        />
      );
    }

    const { container } = render(<Harness />);
    pick(container, [image('member.png')]);
    fireEvent.click(await screen.findByRole('img', { name: 'member.png' }));
    expect(await screen.findByRole('dialog', { name: 'member.png' })).toBeInTheDocument();

    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.uploadBlob).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('refuses a file by quota before it makes a preview', async () => {
    const big = new File([new Uint8Array(11 * 1024 * 1024)], 'big.png', {
      type: 'image/png',
    });
    const { container } = render(
      <AssistantComposer
        assistant={ASSISTANT}
        quota={QUOTA}
        draft=""
        onDraft={() => undefined}
        onAsk={() => undefined}
      />
    );

    pick(container, [big]);
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('img')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
