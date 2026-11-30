import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import type { ChatFieldHandle } from '@/frontend/ui/chats/chat-field';
import { ToolsTray } from '@/frontend/ui/chats/tools-tray';

const LABELS = {
  toolbar: 'تنسيق الرَّسالة',
  bold: 'عريض',
  italic: 'مائل',
  underline: 'تسطير',
  strike: 'يتوسطه خط',
  code: 'كود',
  link: 'رابط',
  linkPrompt: 'عنوان الرَّابط',
};

/** A handle the tray can ask for marks without mounting a Tiptap editor. */
function handle() {
  const ref = createRef<ChatFieldHandle>();
  const actions = {
    insertEmoji: vi.fn(),
    focus: vi.fn(),
    toggleBold: vi.fn(),
    toggleItalic: vi.fn(),
    toggleUnderline: vi.fn(),
    toggleStrike: vi.fn(),
    toggleCode: vi.fn(),
    setLink: vi.fn(),
    isActive: vi.fn(() => false),
    dismissTools: vi.fn(),
  };
  ref.current = actions as unknown as ChatFieldHandle;
  return { ref, actions };
}

function renderTray(open: boolean, onClose = vi.fn()) {
  const { ref, actions } = handle();
  render(<ToolsTray open={open} labels={LABELS} field={ref} onClose={onClose} />);
  return { onClose, actions };
}

describe('ToolsTray', () => {
  it('draws no section while closed', () => {
    renderTray(false);
    expect(screen.queryByRole('toolbar', { name: LABELS.toolbar })).not.toBeInTheDocument();
  });

  it('docks the six marks in a full-width section, like the emoji tray', () => {
    renderTray(true);
    const wrapper = document.querySelector('[data-chat-tools="docked"]');
    expect(wrapper).toHaveClass('mt-2', 'w-full', 'animate-in', 'slide-in-from-bottom-2');

    const toolbar = screen.getByRole('toolbar', { name: LABELS.toolbar });
    expect(within(toolbar).getAllByRole('button')).toHaveLength(6);
  });

  it('closes on a press outside', () => {
    const { onClose } = renderTray(true);
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it('stays open when one of its own marks is pressed', () => {
    const { onClose, actions } = renderTray(true);
    const bold = screen.getByRole('button', { name: LABELS.bold });
    fireEvent.pointerDown(bold);
    expect(actions.toggleBold).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape and returns the caret to the field', () => {
    const { onClose } = renderTray(true);
    act(() =>
      document
        .querySelector('[data-chat-tools]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
