import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

import { ChatField, type ChatFieldHandle } from '@/frontend/ui/chats/chat-field';

/** The surface's words, as the thread passes them. */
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

/** The same field on a composer, which is the only surface that words the sheet. */
const EMOJI_LABELS = {
  ...LABELS,
  emoji: {
    open: 'إضافة إيموجي',
    keyboard: 'العودة إلى لوحة المفاتيح',
    search: 'ابحث عن إيموجي',
    noResults: 'لا نتائج',
    recent: 'الأخيرة',
    categories: {
      smileys: 'الوجوه',
      gestures: 'الإيماءات',
      hearts: 'القلوب',
      animals: 'الحيوانات',
      food: 'الطعام',
      activity: 'الأنشطة',
      travel: 'السفر',
      objects: 'الأشياء',
      symbols: 'الرموز',
    },
  },
};

/**
 * The message field is an editor (ADR-0193): one paragraph of inline marks,
 * Enter is a line break, and the stored text is what the bubble will render.
 * What it writes is tested in `shared/text/chat-markdown`; this is the surface —
 * its direction, its ceiling and the marks it opens on.
 */
async function open(value = '', onChange = vi.fn()) {
  render(
    <ChatField
      value={value}
      onChange={onChange}
      ariaLabel="نص الرسالة"
      placeholder="اكتب"
      labels={LABELS}
      maxLength={4000}
    />
  );
  return { field: await screen.findByRole('textbox', { name: 'نص الرسالة' }), onChange };
}

describe('ChatField', () => {
  it('takes its direction from the text and caps its height', async () => {
    const { field } = await open();

    expect(field).toHaveAttribute('dir', 'auto');
    expect(field).toHaveClass('tiptap');
    // The ceiling is the row's, not the textarea's: the field scrolls inside it.
    expect(field).toHaveClass('max-h-32');
  });

  it('carries the accessible name the thread words for it', async () => {
    const { field } = await open();

    expect(field).toHaveAttribute('role', 'textbox');
    expect(field).toHaveAttribute('aria-multiline', 'true');
  });

  it('opens on the marks the stored text holds', async () => {
    render(
      <ChatField
        value="**عريض**"
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={LABELS}
        maxLength={4000}
      />
    );

    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });
    expect(field.querySelector('strong')).toHaveTextContent('عريض');
  });

  it('wraps a token that reaches the edge instead of widening the row', async () => {
    const { field } = await open();

    // `wrap-anywhere` is what lets a token with no space in it break; with
    // `break-words` its min-content width still set the row's width, and the
    // field pushed the composer (and the panel) wider than its container.
    expect(field).toHaveClass('wrap-anywhere');
  });

  it('keeps the field read-only when it is disabled', async () => {
    render(
      <ChatField
        value="سلام"
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={LABELS}
        maxLength={4000}
        disabled
      />
    );

    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });
    expect(field).toHaveAttribute('contenteditable', 'false');
  });
});

describe('ChatField emoji', () => {
  it('reports the switch rather than drawing the tray itself', async () => {
    const onEmojiOpenChange = vi.fn();
    render(
      <ChatField
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        onEmojiOpenChange={onEmojiOpenChange}
      />
    );

    const trigger = await screen.findByRole('button', { name: 'إضافة إيموجي' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);

    expect(onEmojiOpenChange).toHaveBeenCalledWith(true);
  });

  it('turns into the keyboard switch while the tray is open', async () => {
    const onEmojiOpenChange = vi.fn();
    render(
      <ChatField
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        emojiOpen
        onEmojiOpenChange={onEmojiOpenChange}
      />
    );

    const trigger = await screen.findByRole('button', { name: 'العودة إلى لوحة المفاتيح' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(trigger);

    expect(onEmojiOpenChange).toHaveBeenCalledWith(false);
  });

  it('writes a glyph at the caret through the handle the composer holds', async () => {
    const onChange = vi.fn();
    const ref = createRef<ChatFieldHandle>();
    render(
      <ChatField
        ref={ref}
        value=""
        onChange={onChange}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        onEmojiOpenChange={vi.fn()}
      />
    );
    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });

    act(() => ref.current?.insertEmoji('😀'));

    // The tray's press moved the focus, not the caret: the glyph lands where
    // the member left the cursor, and the row reports the new draft.
    expect(onChange).toHaveBeenCalledWith('😀');
    expect(field).toHaveTextContent('😀');
  });

  it('draws the smiley inside the field, where the text will not run under it', async () => {
    render(
      <ChatField
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        onEmojiOpenChange={vi.fn()}
      />
    );

    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });
    expect(field).toHaveClass('pr-10');
    expect(screen.getByRole('button', { name: 'إضافة إيموجي' })).toHaveClass('right-1');
  });

  it('draws no smiley in the bubble a line is edited in', async () => {
    const { container } = render(
      <ChatField
        value="سلام"
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        compact
      />
    );

    await screen.findByRole('textbox', { name: 'نص الرسالة' });
    expect(screen.queryByRole('button', { name: 'إضافة إيموجي' })).not.toBeInTheDocument();
    // No tray, so no press to hand back: the marker stays off.
    expect(container.querySelector('[data-emoji-field]')).toBeNull();
  });

  it('marks its root as the field the tray hands a press back to', async () => {
    const { container } = render(
      <ChatField
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={EMOJI_LABELS}
        maxLength={4000}
        onEmojiOpenChange={vi.fn()}
      />
    );

    await screen.findByRole('textbox', { name: 'نص الرسالة' });
    expect(container.querySelector('[data-emoji-field]')).not.toBeNull();
  });
});

describe('ChatField selection tools', () => {
  const original = window.getSelection.bind(window);

  afterEach(() => {
    Object.defineProperty(window, 'getSelection', {
      configurable: true,
      value: original,
    });
  });

  /** A long-press selection inside the field, as jsdom has no real range. */
  function selectInside(field: HTMLElement) {
    const selection = {
      isCollapsed: false,
      rangeCount: 1,
      anchorOffset: 0,
      focusOffset: 3,
      toString: () => 'Hey',
      getRangeAt: () => ({
        commonAncestorContainer: field,
        getBoundingClientRect: () => ({
          top: 100,
          left: 100,
          width: 40,
          height: 20,
          right: 140,
          bottom: 120,
        }),
      }),
    };
    Object.defineProperty(window, 'getSelection', {
      configurable: true,
      value: () => selection,
    });
    act(() => document.dispatchEvent(new Event('selectionchange')));
    return selection;
  }

  async function renderField(onToolsOpenChange = vi.fn()) {
    render(
      <ChatField
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={LABELS}
        maxLength={4000}
        onToolsOpenChange={onToolsOpenChange}
      />
    );
    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });
    return { field, onToolsOpenChange };
  }

  it('asks its surface to dock the marks on a selection', async () => {
    const { field, onToolsOpenChange } = await renderField();
    selectInside(field);

    expect(onToolsOpenChange).toHaveBeenCalledWith(true);
    // The field itself draws no section: the surface owns what sits under it.
    expect(screen.queryByRole('toolbar', { name: LABELS.toolbar })).not.toBeInTheDocument();
  });

  it('asks its surface to take the marks away when the selection collapses', async () => {
    const { field, onToolsOpenChange } = await renderField();
    const selection = selectInside(field);

    selection.isCollapsed = true;
    act(() => document.dispatchEvent(new Event('selectionchange')));
    expect(onToolsOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('does not reopen on the same selection the tray dismissed', async () => {
    const ref = createRef<ChatFieldHandle>();
    const onToolsOpenChange = vi.fn();
    render(
      <ChatField
        ref={ref}
        value=""
        onChange={vi.fn()}
        ariaLabel="نص الرسالة"
        labels={LABELS}
        maxLength={4000}
        onToolsOpenChange={onToolsOpenChange}
      />
    );
    const field = await screen.findByRole('textbox', { name: 'نص الرسالة' });
    selectInside(field);

    act(() => ref.current?.dismissTools());
    act(() => document.dispatchEvent(new Event('selectionchange')));
    expect(onToolsOpenChange).toHaveBeenCalledTimes(1);
  });
});
