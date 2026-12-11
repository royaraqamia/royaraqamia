# The printed page ships on the mapping, and the layout stays the seam

P5 chose the printed Madani Mushaf's boundaries — 604 pages, 30 juz, 60 hizbs and
15 sajdas — from Tanzil's metadata, and deliberately left the page-per-screen view
unbuilt: the KFGQPC line-exact layout has no readable licence (ADR-0057), so
ADR-0108 kept the toggle unbuilt "rather than built wrong".

The owner asked for the reading view a printed book gives: the sura page gains a
second tab, and a page is the unit. That splits the old question in two. The
_mapping_ is exact and licence-clean: a page's opening Ayah is committed, and the
next page's opening closes it. The _layout_ — which word ends which of fifteen
lines — is the unlicensed part.

## The decision

- **A page ships on the mapping.** `/quran/page/[n]` is one static route per
  printed page, generated from `public/quran/meta/pages.json`. Its contents are the
  Ayat between this page's opening and the next one's, across suras, exactly as the
  printed page holds them.
- **The line setting inside a page is ours, and the page says so by not claiming
  otherwise.** No fixed fifteen lines, no line-exact promise, no facsimile. It is a
  framed reading page in the reader's own face, not a photograph of an edition.
  When KFGQPC's layout is licensed it replaces the line setting inside the same
  route; the mapping is the seam ADR-0108 named.
- **The two views are two URLs, joined by links.** The sura is `/quran/[surah]` and
  the printed page is `/quran/page/[n]`; each carries the pair as two links with
  `aria-current="page"`, not as a tablist, because they are two documents (#2176).
  The sura stays the default.
- **A page crosses suras, and its route owns that.** A printed page can open
  mid-sura and close in the next one, so the page is not nested inside the sura
  URL: an inline `?view=mushaf` tab could neither stay `force-static` nor avoid a
  second address for every page. The page carries one session per sura it draws, so
  a Bookmark, a Reading position and the playing highlight stay keyed by
  (sura, Ayah).
- **The remembered view steers the reader's own next sura link, never the URL.**
  The choice is device-local (`royaraqamia:quran:view`) and the index, search and
  the reader's places use it; a link that names a view still opens what it names,
  and no effect redirects a sura into a page. A redirect would trap the back
  button, and it would make a shared `/quran/page/12` open the sura instead.
- **The page jump opens the page.** A printed page number now answers with the page
  itself rather than with the Ayah that opens it; that was the closest the reader
  could get while the page view did not exist.
- **Tafsir keeps its one panel.** The Ayah's rosette on a page is a link to the
  sura view's tafsir at that Ayah (`?tafsir=N#ayah-N`), so a page holds fifteen
  Ayat without fifteen repeated controls; the study still opens beside the Ayah.
- **Recitation is bound to the page's opening sura.** The float starts at the
  Ayah the page opens at and plays that sura; a page is not a queue, and playback
  does not claim to continue into the next sura.
- **The page is not a second address for the sura in search.** It is canonical to
  itself and is not added to the sitemap; the suras stay the reading unit the
  sitemap advertises.
- **Web first.** The Android screen keeps drawing the sura; `quran-page` is `todo`
  in the parity plan and no port is claimed.

## Why not the alternatives

- **An inline `?view=mushaf` tab on the sura URL.** It makes the route dynamic
  (`force-static` cannot read a query), it duplicates every page's HTML under a
  second URL, and it cannot show a page whole: the page a reader is on starts in
  the previous sura and ends in the next.
- **Clipping pages to the sura.** The tab stays inside the URL, and a "page" is
  no longer the printed page: its edges lose the Ayat the book prints there.
- **Drawing fifteen lines ourselves and calling it the mushaf.** That is the
  facsimile claim ADR-0108 refused: the page would look like a page and disagree
  with every printed copy.
- **Page images from a published edition.** The licence rule is the same one that
  blocked the layout, and 604 images are not a reading surface the reader owns
  offline at the current weight.
- **Redirecting the sura to the remembered view.** It traps the back button and
  overrides the view a link explicitly names.
- **A second copy of the reader's state for pages.** A Bookmark, a Reading
  position and a playing Ayah are all (sura, Ayah); one session per sura segment
  is the same rule the sura page already uses, not a parallel one.

## Consequences

- The build generates 604 more static pages. A page is bounded (the printed page's
  Ayat), so its HTML is small and its reading needs no client JS; each page carries
  one client session per sura it draws, and the 604 pages are not in the precache.
- `shared/copy/quran-page.json` is the page's words, web-only for now; a port must
  add the native side rather than retype them.
- The reading position and a Bookmark now need the fully qualified Ayah id on a
  page (`#ayah-<sura>-<ayah>`), because a page can hold two Ayat numbered alike;
  the sura page keeps its `#ayah-N`.
- The daily weight audit prices both ends of the new pattern
  (`/quran/page/1`, `/quran/page/604`) through `perf/surfaces.json`.
- A licensed KFGQPC layout is now a change to the line setting inside
  `/quran/page/[n]`, not a new view: the route, the tabs, the links and the
  canonical stay.
