'use client';

import { useEffect, useReducer, useRef, type ReactNode, type RefObject } from 'react';
import { Link2 } from 'lucide-react';

import { cn } from '@/frontend/shared/cn';
import type { ChatFieldHandle, ChatFieldLabels } from './chat-field';

/**
 * The six marks, docked by the surface under the composer row.
 *
 * It is the emoji tray's twin: the same wrapper and the same dismissal — an
 * outside press or Escape closes it — but the long press opens it instead of
 * the smiley. It sits outside the row so the field, the clip, the smiley and the
 * send button keep their own places while it comes up from the bottom
 * (ADR-0238). The field owns the selection and the commands; the tray only asks
 * for them through its handle.
 */
export function ToolsTray({
  open,
  labels,
  field,
  onClose,
}: {
  open: boolean;
  labels: ChatFieldLabels;
  field: RefObject<ChatFieldHandle | null>;
  onClose: (focusField: boolean) => void;
}) {
  const wrapper = useRef<HTMLDivElement | null>(null);
  // A mark changes what is active; the tray reads the field again on each press.
  const [, repaint] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (!open) return;

    const dismissOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (wrapper.current?.contains(target)) return;
      onClose(false);
    };

    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [onClose, open]);

  if (!open) return null;

  const press = (apply: () => void) => {
    apply();
    repaint();
  };

  return (
    <div
      ref={wrapper}
      data-chat-tools="docked"
      // Escape belongs to the tray while it is open: without the stop it would
      // reach the assistant panel's dialog and close the whole conversation.
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }}
      className="mt-2 w-full duration-200 animate-in fade-in-0 slide-in-from-bottom-2"
    >
      <div
        role="toolbar"
        aria-label={labels.toolbar}
        className="flex w-full items-center justify-center gap-1 rounded-xl border border-border/80 bg-popover px-1.5 py-1 text-popover-foreground shadow-lg"
      >
        <ToolButton
          label={labels.bold}
          active={field.current?.isActive('bold')}
          onPress={() => press(() => field.current?.toggleBold())}
        >
          <span aria-hidden className="text-[13px] font-bold">
            B
          </span>
        </ToolButton>
        <ToolButton
          label={labels.italic}
          active={field.current?.isActive('italic')}
          onPress={() => press(() => field.current?.toggleItalic())}
        >
          <span aria-hidden className="text-[13px] italic">
            I
          </span>
        </ToolButton>
        <ToolButton
          label={labels.underline}
          active={field.current?.isActive('underline')}
          onPress={() => press(() => field.current?.toggleUnderline())}
        >
          <span aria-hidden className="text-[13px] underline underline-offset-2">
            U
          </span>
        </ToolButton>
        <ToolButton
          label={labels.strike}
          active={field.current?.isActive('strike')}
          onPress={() => press(() => field.current?.toggleStrike())}
        >
          <span aria-hidden className="text-[13px] line-through">
            S
          </span>
        </ToolButton>
        <ToolButton
          label={labels.code}
          active={field.current?.isActive('code')}
          onPress={() => press(() => field.current?.toggleCode())}
        >
          <span aria-hidden className="font-mono text-[10px]">
            {'</>'}
          </span>
        </ToolButton>
        <ToolButton
          label={labels.link}
          active={field.current?.isActive('link')}
          onPress={() => press(() => field.current?.setLink())}
        >
          <Link2 size={14} />
        </ToolButton>
      </div>
    </div>
  );
}

function ToolButton({
  label,
  active,
  onPress,
  children,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      // The press is the action: by the time a `click` fires the field may have
      // lost the selection it was meant to mark. Keyboard activation has no
      // press, so it keeps its own path.
      onPointerDown={(event) => {
        event.preventDefault();
        onPress();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onPress();
      }}
      className={cn(
        'inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-safe hover:bg-muted/70 hover:text-foreground',
        active && 'bg-primary/10 text-primary'
      )}
    >
      {children}
    </button>
  );
}
