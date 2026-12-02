# Public documents are the crawl surface

ADR-0146 made Home the door and ADR-0156/0168 made every app root a tab of it:
the product pages kept their server-rendered documents, but `next.config.js`
redirected their clean URLs to `/?tab=/...`. The sitemap then submitted those
query URLs, whose canonical was `/` and whose body was a client skeleton. A
crawler could read neither the document (it was behind a 307) nor the tab (it
had no server content). AI crawlers, which do not hydrate React, saw a loading
skeleton on every one of those addresses.

## Decision

1. **Clean paths are the public documents.** `/news`, `/rates`, `/scan`,
   `/quran`, `/athkar`, `/notes`, `/habitflow` and `/spendtrack` answer 200 with
   their own title, canonical and structured data. `/?tab=/...` is Home's client
   state and stays canonical `/`. This partially reverses ADR-0168 for crawlers
   only — no link, nav item, card or CTA is added, and Home remains the only
   door a visitor is shown.
2. **One registry owns the crawl surface.** `shared/contracts/seo-surfaces.ts`
   lists every public path with its title, description, render class and crawl
   policy. `robots.ts`, `sitemap.ts` and `/llms.txt` derive from it, so a page
   cannot be submitted but blocked, or crawlable but never submitted.
3. **Head-only where the document is a shell.** The six surfaces whose server
   HTML carries no content (News, Scan, Notes, HabitFlow, SpendTrack and the
   LinkSnap tab) are discoverable by name, canonical and JSON-LD, not by body
   text. No visible copy was added to them to make them rank.
4. **Structured data only for content the page renders.** `Organization` and
   `WebSite` are emitted on `/` and `/app-info`, not in the root layout: a
   script in the shared shell added bytes to every document and pushed `/quran/2`
   over its 96 KB gzip budget. `BlogPosting`, `ProfilePage`, `ItemList`,
   `TechArticle` and the existing `FAQPage` name real content on their pages.
   No ratings, breadcrumbs, `SearchAction` or `SoftwareApplication` is claimed
   for a client shell.
5. **Private space says `noindex` on the page as well as in `robots.txt`.**
   Account, assistant, admin, notifications, chats, coding and the two follow
   lists carry page-level directives; `/account/faq` overrides its parent's
   `noindex` because it is public copy.

## Why not the alternatives

- **Keep `/?tab=/...` as the canonical address.** It would preserve ADR-0168
  exactly, but Google collapses the query to `/` and an AI crawler never sees a
  tab's content. The app's own sitemap comment already says `/news` is not a
  document a crawler can rank.
- **Give every tool a new landing page.** It would make the tools fully
  readable, but it changes the product: Home is the only door. The owner chose
  head-only instead.
- **Serve a different document to crawlers.** User-agent cloaking would hide the
  real page from visitors and is a violation, not an optimisation.

## Consequences

- `npm run check:seo` fails when a registered path is a redirect source, is
  blocked by robots, or is missing from `/llms.txt`.
- Ranking and citation are still a search engine's decision. The change makes
  every public surface crawlable, canonical and machine-readable; it does not
  guarantee an index entry or an AI citation.
- The edge-cache contract is unchanged: `/account/faq` stays `private` there
  even though it is public copy (`check:edge`), so it costs an origin read.
