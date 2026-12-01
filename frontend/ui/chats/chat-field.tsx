'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { Keyboard, Smile } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import {
  chatDocToMarkdown,
  chatMarkdownToDoc,
  isSafeHref,
  type ProseMirrorNode,
} from '@/shared/text/chat-markdown';
import type { ChatEmojiLabels } from './emoji-catalog';
import { prefetchEmojiPicker } from './emoji-tray';

/** The surface's words for the six marks: the field draws them, it does not own them. */
export interface ChatFieldLabels {
  toolbar: string;
  bold: string;
  italic: string;
  underline: string;
  strike: string;
  code: string;
  link: string;
  linkPrompt: string;
  /**
   * The emoji sheet's words. A surface that leaves them out draws no smiley —
   * the bubble a line is edited in is not a composer, and asking it to word a
   * picker nobody opens would be copy the pair check cannot see.
   */
  emoji?: ChatEmojiLabels;
}

/**
 * What a composer's emoji tray writes through.
 *
 * The tray sits below the composer's row rather than inside the field, because
 * a composer owns what sits under it; the field is the only thing that knows
 * where the caret is, so the composer asks it by name (ADR-0225's 2026-11-28
 * amendment).
 */
export interface ChatFieldHandle {
  /** Writes a glyph at the caret, which the tray's press did not move. */
  insertEmoji: (glyph: string) => void;
  /** Puts the caret back in the field, raising the keyboard on a phone. */
  focus: () => void;
  /** The six marks the composer's tools tray applies on the field's own selection. */
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleUnderline: () => void;
  toggleStrike: () => void;
  toggleCode: () => void;
  setLink: () => void;
  isActive: (mark: string) => boolean;
  /** Remembers a dismissal so the same selection does not reopen the tray. */
  dismissTools: () => void;
}

/**
 * The message field (ADR-0193).
 *
 * It is a rich editor holding *one* paragraph of inline marks, not a document:
 * Enter is a line break rather than a new block, because a message has no
 * blocks, and the marks are the six the bubble can draw. What the field writes
 * is the stored text — `chatDocToMarkdown` — so the words a member sends are the
 * words the bubble renders, and a message edited tomorrow opens on the same
 * marks.
 *
 * Selecting a word — long-press on a phone, drag on a desktop — opens the six
 * marks in a section docked under the field, the way the emoji tray opens: it
 * comes up from the bottom, the field makes room for it, and it goes away on an
 * outside press, Escape or a cancelled selection (ADR-0238). Below the field it
 * never competes with the browser's own callout above the words. A button acts
 * on the press and cancels it, so the selection survives the mark.
 */
interface ChatFieldProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * The surface's own ceiling — `CHAT_BODY_MAX` here, `POST_COMMENT_MAX_LENGTH`
   * on a post's thread. The editor refuses to outgrow what the server accepts.
   */
  maxLength: number;
  /** A keystroke, for the member thread's typing channel. */
  onTyping?: () => void;
  /** The field became empty: the member stopped rather than pausing. */
  onDraftEmpty?: () => void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  /** The edit box inside a bubble: one row, no placeholder. */
  compact?: boolean;
  className?: string;
  onFocus?: () => void;
  /** The surface's words for the six marks: the field draws them, it does not own them. */
  labels: ChatFieldLabels;
  /** Whether the composer's tray is open, so the smiley is the switch back. */
  emojiOpen?: boolean;
  /** The smiley asks the composer to open or close the tray it draws. */
  onEmojiOpenChange?: (open: boolean) => void;
  /** The tools section belongs to the surface that docks it under the row. */
  onToolsOpenChange?: (open: boolean) => void;
}

export const ChatField = forwardRef<ChatFieldHandle, ChatFieldProps>(function ChatField(
  {
    value,
    onChange,
    onTyping,
    onDraftEmpty,
    ariaLabel,
    placeholder,
    disabled,
    compact = false,
    className,
    onFocus,
    labels,
    maxLength,
    emojiOpen = false,
    onEmojiOpenChange,
    onToolsOpenChange,
  },
  ref
) {
  const editorRef = useRef<Editor | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** The selection a dismissal closed on, so it does not reopen without a new one. */
  const dismissedFor = useRef<string | null>(null);
  const toolsOpen = useRef(false);
  /** The surface docks the section; the field only says when a selection asks for it. */
  const setToolsOpen = useCallback(
    (open: boolean) => {
      if (toolsOpen.current === open) return;
      toolsOpen.current = open;
      onToolsOpenChange?.(open);
    },
    [onToolsOpenChange]
  );
  /** The bubble a line is edited in is not a composer, so it draws no smiley. */
  const offersEmoji = Boolean(labels.emoji) && Boolean(onEmojiOpenChange) && !compact && !disabled;
  /** The newest value this field wrote, so an external reset is not mistaken for typing. */
  const emitted = useRef(value);

  const notify = useCallback(
    (next: string) => {
      if (next.length > maxLength) return false;
      if (next === emitted.current) return true;
      emitted.current = next;
      onChange(next);
      if (!onTyping) return true;
      if (next.trim()) onTyping();
      else onDraftEmpty?.();
      return true;
    },
    [maxLength, onChange, onDraftEmpty, onTyping]
  );

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        // A message is one paragraph with line breaks: no blocks, no lists.
        heading: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
      }),
      ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
    ],
    content: chatMarkdownToDoc(value),
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
        dir: 'auto',
        // A message field is a control, not prose.
        //
        // The base sheet sizes every paragraph as body copy
        // (`--type-body-size`, a fluid 16-18px at 1.6 leading), and that rule
        // outranks the size this element declares: the field drew 18px/28.8px
        // while asking for 14px, so it stood 46.8px tall and the paperclip and
        // the end button — pinned to its foot — read 3.4px low (#1583). The
        // paragraph inherits the field's own type instead, which keeps one line
        // on the height the row is built on and lets a new line cost exactly one
        // line box.
        class: cn(
          'tiptap outline-none wrap-anywhere whitespace-pre-wrap [&_p]:[font:inherit]',
          compact ? 'min-h-8 text-sm' : 'min-h-11 max-h-32 overflow-y-auto',
          className,
          // The smiley is pinned inside the field at its start edge, so the text
          // needs the gutter on that side or a long line runs under it.
          offersEmoji ? 'pr-10' : ''
        ),
      },
      // Enter is a line, never a new block and never a send.
      handleKeyDown: (_view, event) => {
        if (event.key !== 'Enter') return false;
        event.preventDefault();
        editorRef.current?.chain().setHardBreak().run();
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      const next = chatDocToMarkdown(current.getJSON() as ProseMirrorNode);
      if (notify(next)) return;
      // Over the ceiling: put back the newest acceptable text rather than let
      // the field grow past what the contract will accept.
      current.commands.setContent(chatMarkdownToDoc(emitted.current), { emitUpdate: false });
      current.commands.focus('end');
    },
    onFocus: () => setToolsOpen(false),
  });

  useEffect(() => {
    editorRef.current = editor ?? null;
    if (editor) editor.setEditable(!disabled);
  }, [editor, disabled]);

  // An external change — a send that clears the draft, a saved edit — reaches
  // the field here. Comparing the serialised document keeps a keystroke from
  // resetting the cursor it just moved.
  useEffect(() => {
    if (!editor) return;
    const current = chatDocToMarkdown(editor.getJSON() as ProseMirrorNode);
    if (current === value) return;
    emitted.current = value;
    editor.commands.setContent(chatMarkdownToDoc(value), { emitUpdate: false });
  }, [editor, value]);

  // A selection asks the surface to dock the section; a collapsed or outside
  // selection, or a cancelled long press, asks it to take the section away.
  // The field does not draw the section — its surface owns what sits under the
  // row, the same seam the emoji tray uses (ADR-0238).
  useEffect(() => {
    if (!editor) return;

    const place = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        dismissedFor.current = null;
        setToolsOpen(false);
        return;
      }
      const range = selection.getRangeAt(0);
      if (!editor.view.dom.contains(range.commonAncestorContainer)) {
        setToolsOpen(false);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setToolsOpen(false);
        return;
      }
      const key = `${selection.anchorOffset}|${selection.focusOffset}|${selection.toString()}`;
      if (dismissedFor.current === key) return;
      dismissedFor.current = null;
      setToolsOpen(true);
    };

    document.addEventListener('selectionchange', place);
    return () => document.removeEventListener('selectionchange', place);
  }, [editor, setToolsOpen]);

  const setLink = useCallback(() => {
    if (!editor) return;
    const previous = editor.getAttributes('link').href as string | undefined;
    const href = window.prompt(labels.linkPrompt, previous ?? 'https://');
    if (href === null) return;
    const trimmed = href.trim();
    if (trimmed === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    if (!isSafeHref(trimmed)) return;
    editor
      .chain()
      .focus()
      .extendMarkRange('link')
      .setLink({ href: trimmed, class: 'mention' })
      .run();
  }, [editor, labels.linkPrompt]);

  /**
   * A picked glyph goes in at the caret, and the tray stays open so three
   * hearts are three taps. The command runs on the editor's own selection: the
   * press moved the DOM focus into the tray, not the field's place in the text,
   * which ProseMirror keeps across the blur.
   *
   * It reads the editor through the ref because the composer reaches it after
   * the early return that draws the placeholder box.
   */
  const insertEmoji = useCallback((glyph: string) => {
    editorRef.current?.chain().insertContent(glyph).run();
  }, []);

  const dismissTools = useCallback(() => {
    const selection = window.getSelection();
    dismissedFor.current = selection
      ? `${selection.anchorOffset}|${selection.focusOffset}|${selection.toString()}`
      : null;
  }, []);

  useImperativeHandle(ref, () => {
    const act = (apply: (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => {
      const current = editorRef.current;
      if (current) apply(current.chain().focus()).run();
    };
    return {
      insertEmoji,
      focus: () => {
        editorRef.current?.chain().focus().run();
      },
      toggleBold: () => act((chain) => chain.toggleBold()),
      toggleItalic: () => act((chain) => chain.toggleItalic()),
      toggleUnderline: () => act((chain) => chain.toggleUnderline()),
      toggleStrike: () => act((chain) => chain.toggleStrike()),
      toggleCode: () => act((chain) => chain.toggleCode()),
      setLink,
      isActive: (mark: string) => editorRef.current?.isActive(mark) ?? false,
      dismissTools,
    };
  }, [insertEmoji, setLink, dismissTools]);

  if (!editor) {
    return (
      <div
        className={cn('animate-pulse rounded-xl bg-muted/30', compact ? 'h-8' : 'h-11', className)}
        aria-hidden="true"
      />
    );
  }

  return (
    <div
      ref={rootRef}
      className="relative w-full"
      onFocusCapture={onFocus}
      // The tray hands a press here back to the field instead of treating it
      // as an outside press (ADR-0225's amendment). Only a composer draws a
      // tray, so only its field carries the marker.
      data-emoji-field={offersEmoji ? '' : undefined}
    >
      <EditorContent editor={editor} />

      {offersEmoji && labels.emoji ? (
        <button
          type="button"
          // The tray's outside-press dismisser leaves this press alone: it is
          // the switch, and closing here would reopen it on the same tap.
          data-emoji-toggle=""
          aria-label={emojiOpen ? labels.emoji.keyboard : labels.emoji.open}
          aria-expanded={emojiOpen}
          // The press that opens the tray is also the moment the chunk is worth
          // fetching, so the panel is already there by the time it draws.
          onPointerEnter={prefetchEmojiPicker}
          onFocus={prefetchEmojiPicker}
          onClick={() => {
            const next = !emojiOpen;
            onEmojiOpenChange?.(next);
            // Closing is the keyboard switch: the caret goes back to the field
            // and a phone raises the alphabet keyboard over it.
            if (!next) editor.chain().focus().run();
          }}
          className="absolute right-1 bottom-1.5 inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted/60 hover:text-foreground"
        >
          {emojiOpen ? (
            <Keyboard size={16} aria-hidden="true" />
          ) : (
            <Smile size={16} aria-hidden="true" />
          )}
        </button>
      ) : null}
    </div>
  );
});
