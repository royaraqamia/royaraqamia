import { Mark, mergeAttributes, type Editor } from '@tiptap/core';
import type TurndownService from 'turndown';

/**
 * The cloze chip, in the rich editor (ADR-0265).
 *
 * A card stores `{{c1::answer}}`; the writer should never type that. The mark
 * paints the selected words as a chip, the Markdown conversion writes the
 * stored marker back, and the read-back wraps a stored marker in the span the
 * mark parses — so the editor, the review, the `.apkg` export and an imported
 * package all keep speaking the one format.
 */
export const CLOZE_SOURCE = /\{\{c(\d+)::([\s\S]*?)\}\}/g;

/** Wraps stored markers in the span the mark parses, after Markdown became HTML. */
export function withClozeMarks(html: string): string {
  return html.replace(CLOZE_SOURCE, '<span data-cloze="$1">$2</span>');
}

export const Cloze = Mark.create({
  name: 'cloze',
  addAttributes: () => ({
    index: {
      default: 1,
      parseHTML: (element) => Number(element.getAttribute('data-cloze')) || 1,
      renderHTML: (attributes) => ({ 'data-cloze': attributes.index }),
    },
  }),
  parseHTML: () => [{ tag: 'span[data-cloze]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { class: 'cloze-chip' }),
    0,
  ],
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => toggleCloze(this.editor) };
  },
});

/** The next free answer number in this document: a new blank becomes c2, c3… */
export function nextClozeIndex(editor: Editor): number {
  let highest = 0;
  editor.state.doc.descendants((node) => {
    const mark = node.marks.find((candidate) => candidate.type.name === 'cloze');
    if (mark) highest = Math.max(highest, Number(mark.attrs.index) || 1);
  });
  return highest + 1;
}

/** Hides the selected words, or shows them again when the selection already is one. */
export function toggleCloze(editor: Editor): boolean {
  const { empty } = editor.state.selection;
  if (empty) return false;

  if (editor.isActive('cloze')) {
    editor.chain().focus().unsetMark('cloze').run();
    return true;
  }

  editor
    .chain()
    .focus()
    .setMark('cloze', { index: nextClozeIndex(editor) })
    .run();
  return true;
}

/** The stored format: a chip is `{{c1::…}}` in the Markdown every reader knows. */
export function registerClozeRule(turndown: TurndownService): void {
  turndown.addRule('cloze', {
    filter: (node) =>
      node.nodeName === 'SPAN' && (node as HTMLElement).getAttribute('data-cloze') !== null,
    replacement: (content, node) => {
      const index = (node as HTMLElement).getAttribute('data-cloze') || '1';
      return `{{c${index}::${content}}}`;
    },
  });
}
