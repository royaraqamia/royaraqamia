import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cn } from '@/frontend/shared/cn';

/**
 * One card side, a deck description or a shared preview, as the writer meant it.
 *
 * A card is stored as Markdown — the rich editor's one format — so every place
 * that is not the editor reads it back through this one renderer. Images are
 * not drawn: the product keeps text only (an imported package's media is
 * dropped, and the export says so), and a remote picture inside a card would be
 * a tracking pixel the member never asked for.
 */
export function CardText({ markdown, className }: { markdown: string; className?: string }) {
  if (markdown.trim() === '') return null;

  return (
    <div
      dir="auto"
      className={cn(
        'prose prose-sm dark:prose-invert max-w-none break-words prose-p:my-1.5 prose-pre:my-2',
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: () => null,
          a: ({ node: _node, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer" />
          ),
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
