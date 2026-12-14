import ReactMarkdown, { type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import type { LanguageFn } from 'lowlight';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import python from 'highlight.js/lib/languages/python';
import markdown from 'highlight.js/lib/languages/markdown';

import { ViewerImageLink } from '@/frontend/ui/viewer/viewer-launcher';
import { markdownImageSources, viewerImageIndexOf } from '@/frontend/ui/viewer/viewer-item';
import { remarkHeadingIds } from '@/shared/markdown/heading-ids';
import { remarkMentions } from '@/shared/markdown/remark-mentions';

const highlightLanguages: Record<string, LanguageFn> = {
  javascript,
  js: javascript,
  jsx: javascript,
  typescript,
  ts: typescript,
  xml,
  html: xml,
  css,
  json,
  bash,
  shell: bash,
  sh: bash,
  sql,
  python,
  py: python,
  markdown,
  md: markdown,
};

const highlightOptions = { languages: highlightLanguages, detect: false } as const;

/** The id `remarkHeadingIds` put on the heading the body is about to draw. */
function headingElementId(node: ExtraProps['node']): string | undefined {
  const id = node?.properties?.id;
  return typeof id === 'string' ? id : undefined;
}

export interface CommunityPostBodyProps {
  content: string;
  coverImage: string | null;
  excerpt: string;
  /** The handles the body may link; resolved with the render that supplies it. */
  mentionHandles: ReadonlySet<string>;
}

/**
 * A published post's Markdown body (#2506).
 *
 * The one implementation of the article's words: the post page renders it in its
 * server render — no Markdown parser reaches the browser — and the app target's
 * document renders it as a client component, because it has no server. The shell
 * around it (`CommunityPostView`) takes the rendered body as a prop, which is
 * what keeps ReactMarkdown and the syntax highlighter out of the web page's
 * client graph while the two renderers still draw the same article.
 *
 * The prose classes and the heading map are here, never copied into the shell:
 * a heading that gains an id or loses its `#` decoration must change once.
 */
export function CommunityPostBody({
  content,
  coverImage,
  excerpt,
  mentionHandles,
}: CommunityPostBodyProps) {
  const imageSources = markdownImageSources(content, coverImage, excerpt);

  const markdownComponents = {
    h2: (props: React.ComponentPropsWithoutRef<'h2'> & ExtraProps) => {
      const children: React.ReactNode = props.children;
      return (
        <h2
          id={headingElementId(props.node)}
          className="scroll-mt-28 text-2xl sm:text-3xl font-bold tracking-tight text-foreground mt-12 mb-6 pb-3 border-b border-border/40 flex items-center gap-2.5 group"
        >
          <span
            className="text-primary/40 group-hover:text-primary transition-colors duration-200 text-lg sm:text-xl font-mono select-none"
            aria-hidden="true"
          >
            #
          </span>
          <span>{children}</span>
        </h2>
      );
    },
    h3: (props: React.ComponentPropsWithoutRef<'h3'> & ExtraProps) => {
      const children: React.ReactNode = props.children;
      return (
        <h3
          id={headingElementId(props.node)}
          className="scroll-mt-28 text-xl sm:text-2xl font-bold tracking-tight text-foreground mt-8 mb-4 flex items-center gap-2 group"
        >
          <span
            className="text-primary/30 group-hover:text-primary transition-colors duration-200 text-base sm:text-lg font-mono select-none"
            aria-hidden="true"
          >
            ##
          </span>
          <span>{children}</span>
        </h3>
      );
    },
    // A picture in the text is a door to the post's own gallery, not a link
    // out of the app: the same reader the chat attachments use opens on it.
    img: (props: React.ComponentPropsWithoutRef<'img'>) => {
      const src = typeof props.src === 'string' ? props.src : '';
      const at = viewerImageIndexOf(imageSources, src);
      return (
        <ViewerImageLink sources={imageSources} index={at} className="block w-fit cursor-zoom-in">
          <img src={src} alt={props.alt ?? ''} title={props.title} />
        </ViewerImageLink>
      );
    },
  };

  return (
    <div
      data-visual="community-post-body"
      className="cv-auto prose prose-lg dark:prose-invert max-w-none prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-foreground prose-p:leading-relaxed prose-p:text-foreground/90 prose-p:mb-6 prose-a:text-primary prose-a:font-bold prose-a:no-underline hover:prose-a:underline prose-img:rounded-2xl prose-img:shadow-xl prose-img:border prose-img:border-border/50 prose-code:before:content-none prose-code:after:content-none prose-code:bg-muted/80 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-md prose-code:text-sm prose-code:font-mono prose-code:border prose-code:border-border/40 prose-pre:relative prose-pre:bg-muted/90 prose-pre:border prose-pre:border-border/60 prose-pre:rounded-2xl prose-pre:shadow-md prose-blockquote:border-s-primary prose-blockquote:border-s-4 prose-blockquote:bg-muted/30 prose-blockquote:py-3 prose-blockquote:px-6 prose-blockquote:rounded-e-2xl prose-blockquote:not-italic prose-blockquote:text-foreground/90 prose-hr:border-border/50"
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkHeadingIds, [remarkMentions, { handles: mentionHandles }]]}
        rehypePlugins={[[rehypeHighlight, highlightOptions]]}
        components={markdownComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
