'use client';

import { useEffect, useState } from 'react';

import { FILE_VIEWER_COPY } from '../file-viewer-copy';

const MAX_LINES = 2_000;

/**
 * Code and extracted document words. Highlighting is per line on purpose:
 * a highlighted fragment is HTML produced by Highlight.js from escaped text,
 * and splitting its output by a newline can cut a span in half.
 */
export function ViewerText({
  text,
  cut,
  language,
  name,
}: {
  text: string;
  cut?: string | null;
  language: string | null;
  name: string;
}) {
  const [highlighted, setHighlighted] = useState<(string | null)[] | null>(null);

  useEffect(() => {
    let live = true;
    setHighlighted(null);
    if (!language) return;
    void import('../viewer-highlight').then((module) => {
      if (!live) return;
      const lines = text.split('\n').slice(0, MAX_LINES);
      setHighlighted(lines.map((line) => module.viewerHighlight(line, language)));
    });
    return () => {
      live = false;
    };
  }, [text, language]);

  if (text.trim() === '') {
    return <p className="p-6 text-sm text-muted-foreground">{FILE_VIEWER_COPY.noText}</p>;
  }

  const lines = text.split('\n').slice(0, MAX_LINES);
  const truncated = lines.length < text.split('\n').length;

  return (
    <div className="dialog-scrollbar h-full w-full overflow-auto" aria-label={name}>
      <pre
        dir={language ? 'ltr' : 'auto'}
        className="min-w-full whitespace-pre rounded-lg bg-muted/20 p-4 font-mono text-xs leading-6"
      >
        <code>
          {lines.map((line, index) => (
            <span key={index} className="grid grid-cols-[3rem_1fr]">
              <span className="select-none text-right text-muted-foreground/60" aria-hidden="true">
                {index + 1}
              </span>
              {highlighted?.[index] ? (
                <span dangerouslySetInnerHTML={{ __html: highlighted[index]! }} />
              ) : (
                <span>{line}</span>
              )}
            </span>
          ))}
        </code>
      </pre>
      {(cut || truncated) && (
        <p className="p-4 text-xs text-muted-foreground">
          {cut ?? `… ${FILE_VIEWER_COPY.of} ${MAX_LINES}`}
        </p>
      )}
    </div>
  );
}
