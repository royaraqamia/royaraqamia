import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { ChatMessageRow } from '../chat-message-list';
import type { ChatMessage } from '@/shared/contracts/chat';

function baseMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-me',
    senderKind: 'user',
    body: 'hello',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: new Date().toISOString(),
    attachments: [],
    replyTo: null,
    ...overrides,
  };
}

function renderRow(
  message: ChatMessage,
  overrides: Partial<ComponentProps<typeof ChatMessageRow>> = {}
) {
  const props: ComponentProps<typeof ChatMessageRow> = {
    message,
    mine: false,
    canDeleteOthers: true,
    threadTitle: 'المحادثة',
    receipt: null,
    action: null,
    state: undefined,
    onRetry: vi.fn(),
    onResolve: vi.fn(async () => null),
    onEditStart: vi.fn(),
    onDownload: vi.fn(),
    resolveAttachmentUrl: vi.fn(async () => null),
    onDelete: vi.fn(),
    ...overrides,
  };
  return render(<ChatMessageRow {...props} />);
}

describe('ChatMessageRow forwarding', () => {
  it('shows the forwarded tag with a clickable original member name and hides edit', () => {
    const message = baseMessage({
      forwarded: {
        messageId: 'm-original',
        senderKind: 'user',
        sender: {
          id: 'u-original',
          username: 'sender',
          name: 'Sender Full Name',
          avatarUrl: null,
          verified: true,
        },
        specialistKey: null,
        specialistRole: null,
      },
    });
    renderRow(message, { mine: true });

    expect(screen.getByText('محوَّلة')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'عرض ملف Sender Full Name' });
    expect(link).toHaveAttribute('href', '/u/sender');
    expect(link).toHaveTextContent('Sender Full Name');
    expect(screen.queryByRole('button', { name: 'تعديل الرسالة' })).not.toBeInTheDocument();
  });

  it('labels a general assistant message as الوكيل العام and links to its profile', () => {
    const message = baseMessage({
      senderKind: 'user',
      senderId: 'u-me',
      forwarded: {
        messageId: 'm-original',
        senderKind: 'agent',
        sender: null,
        specialistKey: null,
        specialistRole: null,
      },
    });
    renderRow(message);

    const link = screen.getByRole('link', { name: 'عرض ملف الوكيل العام' });
    expect(link).toHaveAttribute('href', '/assistant');
    expect(link).toHaveTextContent('الوكيل العام');
  });

  it('labels a specialist message with the catalogue role and links to the specialist profile', () => {
    const message = baseMessage({
      senderId: 'u-me',
      forwarded: {
        messageId: 'm-original',
        senderKind: 'agent',
        sender: null,
        specialistKey: 'dentist',
        specialistRole: 'طبيب أسنان',
      },
    });
    renderRow(message);

    const link = screen.getByRole('link', { name: 'عرض ملف طبيب أسنان' });
    expect(link).toHaveAttribute('href', '/assistant?specialist=dentist');
    expect(link).toHaveTextContent('طبيب أسنان');
  });

  it('offers forward for a message and enters selection mode on a row tap', () => {
    const message = baseMessage();
    const onForwardMessage = vi.fn();
    const onToggleSelect = vi.fn();
    const { rerender } = renderRow(message, { onForwardMessage });

    fireEvent.click(screen.getByRole('button', { name: 'إرسال إلى محادثة' }));
    expect(onForwardMessage).toHaveBeenCalledWith(message);

    rerender(
      <ChatMessageRow
        message={message}
        mine={false}
        threadTitle="المحادثة"
        receipt={null}
        action={null}
        state={undefined}
        onRetry={vi.fn()}
        onResolve={vi.fn(async () => null)}
        onEditStart={vi.fn()}
        onDownload={vi.fn()}
        resolveAttachmentUrl={vi.fn(async () => null)}
        onDelete={vi.fn()}
        selectionMode
        selected={false}
        onToggleSelect={onToggleSelect}
      />
    );

    fireEvent.click(screen.getByText('hello'));
    expect(onToggleSelect).toHaveBeenCalledWith('m-1');

    const checkbox = screen.getByRole('checkbox', { name: 'تحديد الرسالة' });
    fireEvent.click(checkbox);
    expect(onToggleSelect).toHaveBeenCalledTimes(2);
  });
});
