import { Newspaper } from 'lucide-react';

import { formatDigestDayShort } from '@/shared/contracts/news-constants';
import { CollapsibleText } from '@/frontend/ui/shared/collapsible-text';
import { NEWS_STORY_COPY } from './news-story-copy';
import { formatRelativeTime, sourceDomain } from './news-format';
import { type NewsSearchHit, type NewsStory } from '@/shared/contracts/news';

interface StoryCardProps {
  story: NewsStory | NewsSearchHit;
  /** Set on search results so every hit says which day it came from. */
  digestDate?: string;
}

function isSearchHit(story: NewsStory | NewsSearchHit): story is NewsSearchHit {
  return 'digestDate' in story;
}

/**
 * One story in the digest.
 *
 * The card follows the Community post card's shell — source row at the top,
 * summary as the body, and a muted footer carrying the publication time and the
 * digest day. The whole card opens the original article, while the source row
 * stays a link of its own so a reader can see where the story came from.
 *
 * One field the digest still carries is deliberately not drawn: `whyItMatters`.
 * Two paragraphs of commentary on every card made the digest long enough that a
 * reader scrolled past the stories themselves; the column and the generator keep
 * producing it, so nothing downstream has to change when it comes back.
 */
export function StoryCard({ story, digestDate }: StoryCardProps) {
  const relative = formatRelativeTime(story.sourcePublishedAt);
  const day = digestDate ?? (isSearchHit(story) ? story.digestDate : undefined);
  const domain = sourceDomain(story.sourceUrl);
  const sourceAria = NEWS_STORY_COPY.sourceAria.replace('{sourceName}', story.sourceName);

  return (
    <article
      data-visual="news-story"
      className="group/community relative flex flex-col justify-between rounded-3xl border border-border bg-muted/20 overflow-hidden transition-safe duration-500 ease-out hover:border-border hover:bg-muted/40 hover:-translate-y-1.5 hover:shadow-2xl hover:shadow-background/60 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/50"
    >
      <div
        data-visual="news-story-content"
        className="flex-1 flex flex-col justify-between p-6 sm:p-7 relative"
      >
        <div>
          <a
            href={story.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={sourceAria}
            className="relative z-20 mb-3 flex w-fit items-center gap-2.5 rounded-full transition-safe duration-150 ease-out hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <span className="relative inline-flex size-7 shrink-0">
              <span
                aria-hidden="true"
                className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-primary ring-2 ring-primary/20 transition-transform duration-200 hover:scale-105"
              >
                <Newspaper className="size-3.5" />
              </span>
            </span>
            <span className="flex min-w-0 flex-col text-start">
              <span className="truncate text-xs font-bold text-foreground">{story.sourceName}</span>
              {domain ? (
                <span className="truncate text-[11px] font-medium text-muted-foreground">
                  {domain}
                </span>
              ) : null}
            </span>
          </a>

          <a
            href={story.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={sourceAria}
            className="absolute inset-0 z-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          />

          {story.summary && (
            <CollapsibleText
              lines={4}
              className="mt-3 text-sm text-muted-foreground leading-relaxed font-normal"
              buttonClassName="relative z-20 text-primary hover:text-primary/90"
              expandLabel={NEWS_STORY_COPY.expand}
              collapseLabel={NEWS_STORY_COPY.collapse}
            >
              {story.summary}
            </CollapsibleText>
          )}
        </div>

        <div
          data-visual="news-story-footer"
          className="-mx-6 -mb-6 mt-6 bg-muted/20 px-6 pb-2.5 pt-3 sm:-mx-7 sm:-mb-7 sm:px-7"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            {relative ? (
              <time dateTime={story.sourcePublishedAt ?? undefined} className="font-medium">
                {relative}
              </time>
            ) : null}
            {relative && day ? (
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
            ) : null}
            {day ? <span>{formatDigestDayShort(day)}</span> : null}
          </div>
        </div>
      </div>
    </article>
  );
}
