# The bundled Android app

**Status:** accepted 2026-12-13. The app's work order, replacing
[native-app.md](native-app.md) and superseding [ADR-0089](../adr/0089-the-android-app-is-native.md)
with [ADR-0281](../adr/0281-the-android-app-ships-the-bundled-web.md). The update channel is
[ADR-0282](../adr/0282-the-bundle-updates-without-a-native-rebuild.md). The live-truth boundary is
[ADR-0031's 2026-12-13 amendment](../adr/0031-server-owned-constraints-stay-online-only.md), and the
port gate is [ADR-0118's 2026-12-13 amendment](../adr/0118-a-port-is-switched-on-by-two-measurements.md).

## Goal

The APK ships its member screens in the package and draws them from the same React tree the site
draws, so a member gets three things the remote-URL shell cannot give:

1. **A launch that does not wait for the network.** The document comes from the APK.
2. **A screen that opens offline after a cold start.** Today the launch navigation is never
   worker-controlled, so no cached document is reachable (12 of 12 launches measured,
   [android-shell.md](android-shell.md)).
3. **One design.** Not a port that has to match the page: the page, compiled a second time.

It keeps every native capability the shell already has — FCM push, the recitation service, the
in-app update, the sync wake — because the Capacitor runtime and its plugins stay.

## What ships, and what does not

The split is by the **kind of answer** a screen needs, not by preference.

### Bundled: 46 route patterns

| Group                 | Routes                                                                                                                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The door and its apps | `/`, and the eleven apps the strip holds: `/news`, `/rates`, `/scan`, `/quran`, `/quran/[surah]`, `/quran/page/[page]`, `/athkar`, `/athkar/evening`, `/linksnap`, `/habitflow`, `/spendtrack`, `/notes`, `/cards`, `/cards/[deckId]`, `/cards/[deckId]/review`, `/calculator` |
| Chats                 | `/chats`, `/chats/[id]`, `/chats/new`, `/chats/start`                                                                                                                                                                                                                          |
| Community             | `/community`, `/community/following`, `/community/[slug]`                                                                                                                                                                                                                      |
| Profiles              | `/u/[username]`, `/u/[username]/followers`, `/u/[username]/following`                                                                                                                                                                                                          |
| Notifications         | `/notifications`                                                                                                                                                                                                                                                               |
| Account               | `/account`, `/account/blocked`, `/account/faq`, `/account/plan`, `/account/links`, `/account/news`, `/account/memory`                                                                                                                                                          |
| Assistant and apps    | `/assistant`, `/mcp/apps`, `/mcp/apps/[id]`, `/mcp/guide`                                                                                                                                                                                                                      |
| Plans                 | `/pricing`, `/pricing/subscribe`                                                                                                                                                                                                                                               |
| Auth                  | `/auth/login`, `/auth/error`                                                                                                                                                                                                                                                   |
| Link-reached          | `/cards/shared/[token]`, `/linksnap/unlock/[code]`, `/verify/[code]`                                                                                                                                                                                                           |

`/` is the highest-leverage entry in the list: the eleven apps are tabs on that one document
(`HomeAppSurface`, ADR-0146/0156), so the door's entry carries all eleven surfaces before a single
standalone route is built.

Three rows carry a data rule rather than a document rule:

- **`/rates`** paints the last Rate Snapshot with an "as of" timestamp and revalidates behind it. The
  web answer is already up to an hour old (the server caches the board), so a device copy adds no new
  class of staleness.
- **`/verify/[code]`** ships its shell and never its answer. A cached "valid" for a revoked
  certificate is a legal problem, not a UX one; offline it says it cannot verify now.
- **`/linksnap/unlock/[code]`** ships its shell and keeps the unlock live: the password gates the
  content and can be rotated.

### Remote by rule

| Class           | Routes                                                                              | Why                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operator        | `/admin` and its 20 subpages                                                        | Live moderation reads; a packaged console is readable by anyone who unpacks the APK (ADR-0089), and #971/ADR-0193 has not decided which actions may exist client-side |
| Consent         | `/mcp/connect`                                                                      | A consent screen whose code is minted server-side under PKCE; a packaged copy is a second consent route (ADR-0178)                                                    |
| Legal           | `/privacy`, `/terms`, `/security`, `/app-info`                                      | Policy text frozen in an APK lags a legal change, and none has a door since ADR-0153                                                                                  |
| No product door | `/coding`, `/coding/[taskId]`                                                       | The only reference is a fallback link on one task page                                                                                                                |
| Retired forms   | `/hire`, `/request-project`, `/training/apply`, `/consultation/book`                | They left the UI in ADR-0148; the bundle never carries a screen nobody can open                                                                                       |
| Removed         | `/account/submissions`                                                              | Its row is hidden with this plan: a visible door to forms that no longer exist is a defect                                                                            |
| Auth flows      | `/auth/signup`, `/auth/verify-otp`, `/auth/reset-password`, `/auth/update-password` | Phase 7 (#2509) keeps their submit flows on the site until native email/OTP grants exist; the bundle carries only the sign-in card                                    |
| Origin hand-off | `/migrate`                                                                          | The migration runs once on the old origin before the cutover (ADR-0281); packaging it would migrate the bundle to itself                                              |

Consultation slots stay live for the same reason `/verify` does: a booking reserves a scarce
resource, and a stale slot silently collides ([ADR-0031](../adr/0031-server-owned-constraints-stay-online-only.md)).
There is no `/consultation` page — the form retired in ADR-0148 and `/consultation/book` has no door;
the slots themselves are the live `/api/consultation/slots` answer, so the bundle carries neither.

## The build

Two targets, one tree.

- **The web target** stays exactly what it is: Next.js App Router, RSC, Server Actions, Supabase
  cookies, `proxy.ts`.
- **The app target** compiles the same `frontend/ui/**` into one client-rendered shell document
  (`app-native/entries/shell`), with no RSC and no Server Actions, into `capacitor-web/`. The shell's
  client router answers every bundle route; the diagnostics instrument is the one separate document.
  One manifest names which routes are local and which are remote, generated from the same list this
  document carries ([ADR-0287](../adr/0287-the-app-is-one-shell-document.md)).
- `server.url` is unset; `webDir` is `capacitor-web/`; `NATIVE_SURFACES_VISIBLE` stays `false`.
- A **CI graph gate** refuses an app entry that reaches a server-only module, a cookie read, a
  `searchParams` read or a Server Action. This is the gate that keeps the second target from rotting
  silently.
- An **asset budget** records the raw and gzip size of `capacitor-web/**` and fails on growth beyond
  the recorded ceiling. The spike measured 8.36 MB uncompressed for one surface's worst case
  ([two-origin-spike.md](two-origin-spike.md)).
- **One build, one asset directory.** The shell and the instrument compile in a single Vite build
  into `capacitor-web/assets/`, and `native:build` places the shell at `capacitor-web/index.html`
  and the instrument at `capacitor-web/diagnostics/index.html`. Shared lazy chunks — the assistant
  panel, PDF viewer, markdown and syntax highlighting — are emitted once instead of once per
  document; the per-document builds duplicated them once per document and pushed the release APK
  past the 50 MB Supabase Storage free-plan upload limit. Every document addresses `/assets/...`
  from the bundle root, so clean routes and reloads keep resolving them.
- **One shell, client-side routes (2026-12-17, ADR-0287).** `app-native/shims/next-navigation.ts` keeps
  an owned path inside the shell with `history.pushState`; `app-native/shell-router.tsx` swaps the
  route view inside the one persistent provider stack, preloading route chunks and their CSS on
  intent and keeping the previous screen until the next is ready. A route path never reloads the
  WebView document, and the shell background matches the app's `#121216` token.
- Every route's data read is the one `perf/surfaces.json` already declares. The device tier
  (ADR-0268) is why most of these screens need an entry and no new data layer.

## The seam

- **Origin.** `https://localhost` for the bundle, `https://royaraqamia.com` for the remote classes.
  The CSP, `connect-src` and CORS allowlist are derived per origin, not copied.
- **Crossings.** A remote route opens in the same WebView, so the app never leaves itself and the
  site's worker keeps its caches. The measured cost is the scroll position on the return; the
  `MainActivity.bundledRootFor` behaviour is what makes Back land on the bundled route.
- **Deep links.** `webUrlFor` splits owned from remote: an owned route opens the bundle, a remote one
  the live origin. Without the split, a link to `/habitflow` lands on the remote page.
- **Restore.** The WebView's last-document restore is cleared or mapped, or reopening the app lands
  on the site instead of the bundle.
- **Auth.** The bundle has no site cookie jar, so owned reads and the outbox drain authenticate with
  a Bearer token minted by the app: password grant natively, providers through a Custom Tab and the
  `royar://auth` return, refresh token in Keystore-backed storage, one re-authentication on 401. The
  Keystore key holder is the one the sensitive-cache decision
  ([ADR-0285](../adr/0285-the-key-holder-for-at-rest-protection-is-the-shells-keystore.md)) fixes,
  shared with the bundled read cache. The web keeps cookies and `@supabase/ssr`.
- **Transport.** `frontend/transport/http.ts` gains a base-URL seam, because every `request()` is
  root-relative today and from `https://localhost` it would address the APK.

### The device's data follows the origin

The Local Store (`<product>__<identity>` in IndexedDB), the outbox and the guest namespace are
origin-scoped. The shell loads `royaraqamia.com` today; the bundle loads `https://localhost`, so an
installed member's device data would stay behind. Signed-in rows return because the store is a mirror;
an undrained outbox entry and a guest's rows do not. Phase 10 therefore opens with a one-time
migration: the bundled app loads `royaraqamia.com/migrate` once, that page uploads the old origin's
databases under the identity the device recorded, the new origin pulls them, and the server merges a
claimed identity only after a sign-in proves it. The old copy is deleted when the pull confirms — and
it is the rollback's safety net until then (#2514).

## Evidence, with a phone and one box

The owner has no computer. The instruments are this repository on the VPS and the owner's phone, so
**no gate may need a USB-attached machine**. That rules out `adb`, `chrome://inspect` and the logcat
read `npm run perf:shell` does, and it rules out an emulator: the box has about 2 GB of RAM. What
replaces each:

| Instrument                             | Where it runs     | What it proves                                                                                                                                                             |
| -------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright                             | the box           | the web half: CSP, CORS preflight, the transport, redirects, the page's behaviour                                                                                          |
| Vitest and the `check:*` gates         | the box           | the contract, the tree and the generated evidence                                                                                                                          |
| Robolectric, `npm run android:test`    | the box           | the Compose shell's screens at 393 x 852                                                                                                                                   |
| The app's diagnostics screen           | the phone         | launch spans, the last drain, each route's last state, and one shared report — on the published APK, opened by the version-line gesture; the owner installs no debug build |
| `/api/app-perf` and the failure report | phone to server   | the numbers behind the diagnostics, read from the box with the Supabase CLI                                                                                                |
| The published APK and bundle           | site to the phone | install and update, dispatched from the GitHub web UI                                                                                                                      |
| Airplane mode and screenshots          | the phone         | the cold-start, offline and revert passes                                                                                                                                  |

The rule for every phase below: a gate is either VPS-runnable or phone-runnable. A gate that would
need a cable is cancelled, not deferred. The diagnostics screen is therefore not a release nicety —
it is the instrument phases 6 to 10 read, so it lands in phase 1.

## The phases

Days are sequential for one agent and parallelise across several; the gates are the same either way.

| Phase | Agent-days | Work                                                                                                                                                                                                                                                                                    | Gate                                                                                                                                                                                                                                     |
| ----- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | —          | Folded into phase 1 ([ADR-0284](../adr/0284-the-crossing-is-chosen-before-it-is-measured.md)): the diagnostics screen reports `workerStart` and whether the document came from the bundle, and phase 6 is written on the conservative answer                                            | The two fields ride the launch report phase 1 already ships; no second instrument and no second phone pass                                                                                                                               |
| 1     | 4          | The app target, the manifest, the graph gate, the asset budget, `server.url` unset, and the diagnostics screen (launch spans, `workerStart` and whether the document came from the bundle, the queue, each route's last state, and the cache hit/miss and bytes the read cache reports) | A local document commits; the CI job refuses a server-only import; the diagnostics report reaches the server from the phone                                                                                                              |
| 2     | 5          | The `/` entry: `HomePageContent`, the strip, `HomeAppSurface`, the empty state, the shortener, and ADR-0270's restore and back semantics                                                                                                                                                | All eleven apps open offline with no network at all                                                                                                                                                                                      |
| 3     | 3          | The eleven standalone app routes and their five children, with rates last-seen                                                                                                                                                                                                          | Each opens in airplane mode, cold, with no spinner                                                                                                                                                                                       |
| 4     | 4          | Chats, community, profiles, notifications                                                                                                                                                                                                                                               | Chat thread paints last-seen and queues a send; community and profile open offline                                                                                                                                                       |
| 5     | 3          | Account (six), assistant, the two apps routes, the guide, pricing and subscribe                                                                                                                                                                                                         | Each opens offline from its device tier                                                                                                                                                                                                  |
| 6     | 4          | Crossings, back, deep-link split, restore, `bundledRootFor`, on the assumption that a crossing is a full document navigation the worker does not serve ([ADR-0284](../adr/0284-the-crossing-is-chosen-before-it-is-measured.md))                                                        | On the phone: back lands on the bundled route and an owned link opens locally; the diagnostics report carries both                                                                                                                       |
| 7     | 9          | The auth seam: Bearer, Keystore, provider flow, 401 once, token-scoped client, outbox drain                                                                                                                                                                                             | The server row and the diagnostics screen prove a write queued in airplane mode drained once after reconnect, from a cold process                                                                                                        |
| 8     | 4          | The three link-reached screens, the verify shell, the unlock and shared-deck rules                                                                                                                                                                                                      | A revoked certificate never reads valid from cache                                                                                                                                                                                       |
| 9     | 6          | The bundle channel from ADR-0282: signed artifact, floor, staged rollout, rollback, boot-failure test                                                                                                                                                                                   | The phone installs a published bundle with no native rebuild; a staged bad bundle reverts, per the diagnostics report                                                                                                                    |
| 10    | 8          | The origin migration first (#2514), then the evidence, the offline matrix per screen, the ADRs above, the release notes and the cutover                                                                                                                                                 | The owner's airplane-mode pass: every bundled route opens offline, every remote route opens its page; the migrated rows and guest rows arrive exactly once; screenshots and the diagnostics report, with the server rows read on the box |

Total: **50 agent-days**. Three agents working in parallel, with the owner on the device gates, put
the calendar at **3-4 weeks**; the gates on phases 6, 7 and 10 are the owner's time, not the
agents'.

### Phase 1 landed (2026-12-14, #2503)

The target exists: `npm run native:build` compiles `app-native/entries/**` into `capacitor-web/` with
source maps, `app-native/routes.json` names the 44 bundled patterns against the 18 remote ones,
`npm run check:native-manifest` holds it to this page and to the routes Next serves,
`npm run check:native-graph` refuses an entry that reaches a server-only module, a cookie read, a
`searchParams` read or a Server Action, and `app-native/budget.json` is the asset ceiling. `server.url`
is unset, so the shell boots its own document (`android-shell.md`).

The first document is the diagnostics screen, because it is the instrument phases 6 to 10 read: the
launch spans beside `workerStart` and `localOrigin`, the read cache's first paint and durable usage
(`#2406`, `#2407`), the outbox depth, every bundled route's last state, and one report that reaches
`/api/app-perf` — with the route list and the outbox names staying on the device, since the beacon's
contract names no page. Phase 2 replaces that document with the door's entry.

That document answers `/` today, so a release now would open it for every member.
`npm run check:native-release` refuses exactly that — an instrument at `/`, or no app document at
all — and `android:release`, `android:aab`, `android:publish` and the release workflow (before
Gradle) run it.

The instrument itself stays in the release bundle. The owner has no computer and installs no debug
build, so the phone that holds the published APK is the only place phases 6 to 10 can read it — a
release without it cannot be measured, and `check:native-release` refuses that too. What makes it
safe is that no member is ever shown it: phase 2 moves the panel to `/diagnostics` and builds the
door at `/`, no member-facing screen links to the panel, and the only way in is seven taps on the
version line of the update row in `/account`, inside the shell only
(`frontend/shared/instrument-gesture.ts`). It is shipped, and not shown.

### Phase 2 landed (2026-12-14, #2504)

The door answers `/`: `HomePageContent` in the site's own provider stack — session, home services,
UI, notifications, the Quran player and chat audio — with the site's `global.css`, the page's
`landing.css`, the IBM Plex Sans Arabic and Aref Ruqaa faces, and each app's route stylesheet
arriving with the chunk that draws it. The ten apps are the same lazy boundaries
`home-surface-chunks.ts` already names, so the strip warms and draws the bundles the surfaces
already ship; nothing was copied for the app target.

The instrument moved to `/diagnostics` with `"kind": "instrument"`, which is what makes a release
possible again: `npm run check:native-release` now reports "the door is door; the instrument rides at
/diagnostics", and `npm run check:native-manifest` accepts an instrument document at a path the
plan's bundled table does not list — the site serves no `/diagnostics`, and the path is the shell's.
The panel is still entered only by the seven-tap version-line gesture.

Next's client APIs are answered by `app-native/shims/`, aliased in `vite.native.config.ts` for the
app target only: `next/link`, `next/dynamic`, `next/image` and `next/navigation`. A write to the same
path is a query rewrite of this document (ADR-0156); every other path is a crossing to the live
origin in the same WebView, which is what the shell does today — phase 6 replaces that branch with
`bundledRootFor`. `npm run check:native-graph` gained three narrow rules so the door could be walked
at all: a route stylesheet under `app/` runs no code, the generated `app-version`/`asset-version`
constants are values rather than the backend layer, and the `searchParams` rule refuses the server's
prop instead of every local named `searchParams` (the client hook is what the shim answers).

`app-native/budget.json` was raised deliberately: 270 files, 21.4 MB raw / 5.7 MB gzip, of which the
source maps are about 80% of the raw bytes and the fonts 262 KB. The next APK carries it all;
dropping maps from a release build is a later, separate decision.

Two things this phase does not decide. **Live reads still address `https://localhost`**: the site's
client code fetches `/api/...` relatively, so inside the shell those requests are local 404s until a
read tier prefixes the live origin and the origin allowlist in `proxy.ts` and the route handlers
answers for `https://localhost` — the CORS row in this document's risk table, which is a server
change and not this one. And **the chrome is phase 6's**: the document draws the door, not the
navbar, the bottom bar, the player bar or the return records.

### Phase 3 landed (2026-12-14, #2505)

The ten apps now have documents of their own: fourteen for `/news`, `/rates`, `/scan`, the three
Quran routes, the two Athkar sittings, HabitFlow, SpendTrack, Notes and the three cards routes, and
`/linksnap` keeps the door's document because its root is a tab, not a page (the site redirects it to
`/?tab=/linksnap`). Every document draws the site's own component inside `app/layout.tsx`'s provider
stack (`app-native/app-providers.tsx`, shared with the door) and its route's frame, layout and
stylesheet; nothing was copied.

**A document's address is its route.** Vite emits each pattern at its own directory
(`news/index.html`, `quran/[surah]/index.html`), and `app-native/route-table.ts` turns a path into the
document that answers it: a static pattern is addressed directly, a tab is `index.html?tab=/pattern`,
and a dynamic pattern carries the real path in `?__route=` because its directory cannot name a sura or
a deck. `app-native/route.ts` adopts that route before the first render — one `history.replaceState`,
no request — so `usePathname`, the Quran reader's sura and every link the page builds read `/quran/2`,
not a build detail. The `next/navigation` shim's crossing branch now sends an owned route to that
document and a remote one to the live origin; phase 6 still owns the deep-link split, Back and the
chrome.

**The reading routes read the bundle.** `scripts/native-build.mjs` copies `public/quran` into
`capacitor-web/quran`, so the sura, page, Tafsir and search files are the site's URLs answered from the
APK; `/quran`'s first frame inlines the index, the boundaries and the search manifest the way the
server's build reads them. The Athkar collections are imported and validated at build time. The page
assembly itself is now `shared/contracts/quran-page.ts`, called by both the server loader and the
`/quran/page/[page]` document, and the Tafsir reference is `surahTafsirRef` in the shared contract, so
there is no second interpretation of either.

**Rates paints its last board.** `RatesSurface` keeps the board in the public snapshot scope, paints a
copy before it revalidates, and names it stale with the board's own quote date (ADR-0268, #555). That
made the transport seam real: `frontend/transport/http.ts` prefixes a root-relative read with the site
origin only when the document is the bundled one, and `/api/rates/board`, `/api/news/board` and
`/api/news/search` answer that origin through `backend/transport/cors.ts` — the bundled origin and no
other, no credentials, `Vary: Origin`. The CSP and the derivation for every handler stay phase 6's.

**Source maps left the bundle.** Every document compiles the whole provider stack again, and with
fourteen more of them the maps were 107 MB of a 128 MB bundle — a release WebView has no inspector,
and the crash reports the owner reads are the shell's. `app-native/budget.json` is now 734 files,
31.1 MB raw / 8.7 MB gzip, of which the Quran corpus is 7.3 MB raw; without maps the growth over phase
2 is the corpus plus about 2.4 MB of documents.

Two things this phase does not decide. **The chrome and the crossings**: the strip's links, Back, a
deep link and the shell's restore are phase 6's, and they are what open these documents on the phone —
the box proves each paints offline, the phone pass waits for that navigation. And **the auth seam**:
the documents read as a guest until phase 7's Bearer token, which is why a per-account read that needs
the session still asks the network.

### Phase 4 landed (2026-12-14, #2506)

The member loop has documents: `/notifications`, `/chats`, `/chats/[id]`, `/chats/new`, `/chats/start`,
`/community`, `/community/following`, `/community/[slug]`, `/u/[username]`, `/u/[username]/followers`
and `/u/[username]/following`. The bundle now carries 27 documents.

**One view, two renderers.** These routes are server-rendered pages, and the app target has no RSC,
so the page's screen moved into a component both targets mount: `ChatsPageView`,
`ChatThreadPageView`, `NewChatPageView`, `ChatStartPageView`, `CommunityHubPageView`,
`CommunityFollowingPageView`, `CommunityPostView`, `ProfileView` and the frames
(`CommunityFrame`, `ProfileFrame`). The page keeps its loader, metadata, `generateStaticParams` and
`notFound`; the document keeps a device read of the same answer. Nothing was retyped for the app, so
the two cannot disagree about the screen. `Profile` and the post page use `SeoJsonLd`, which is inert
in a WebView; it is part of the shared view so the site does not lose it. The post's Markdown body is
`CommunityPostBody`: the page renders it in its server render and the document renders it on the
device, and the shell takes either as a prop — so the web page does not ship ReactMarkdown and the
syntax highlighter for a body it already rendered, while both still draw one implementation.

**The reads are the device tier.** The hub paints its public snapshot; a post paints the copy its
comments already kept; `/community/following`, the profile and the two follow lists use
`useCachedRead` (sensitive where the answer is one member's), which the identity registry closes on an
account change. A guest paints the same three empty sentences the page's server render computes,
because `/api/community/following` now carries `followingCount` — the page and the API read the same
`createFollowsService().countsOf` answer.

**One read had no endpoint, and one was narrower than the screen.** The profile already had
`GET /api/u/[username]` for the app's profile port, and it now carries the two public numbers and the
presence stamp the header draws — additive fields in `CommunityMemberSchema`, so an app build from
before them keeps decoding. The follow lists had only a server loader that resolved the session
itself, so `GET /api/me/follows` is new: the private list, `no-store`, with `door: 'either'` because
phase 7's Bearer token is how the bundle will authenticate it. `listOwnFollows` is the loader's list
read without the session, so the page and the API share one query.

**The crossing is derived once.** Phase 3 wrapped the three reads one document made; this phase adds
four surfaces and every endpoint they touch. `proxy.ts` now decides from the request's `Origin`:
the bundle's origin gets the header on every `/api/**` answer, and an `OPTIONS` preflight is answered
there before the update gate and the session, with `authorization` and `content-type` allowed and no
credentials (`backend/transport/cors.ts`). Phase 7's drain is a JSON POST, and it cannot cross
without that. The three per-handler wrappers are gone; the CSP and the document policy stay phase 6's.

**The graph gate reads the directive.** A module under `app/` was refused by its path, which was true
while the entries only imported `frontend/ui/**`. A `'use client'` module there is not a server door —
Next compiles it for the browser — so the gate now refuses a `.tsx` under `app/` only when it is a
server component (no `'use client'`), walks into the client ones, and still refuses every
`backend/**` import, cookie read, `searchParams` prop and Server Action. A `.ts` module there holds no
JSX and no component, and its own imports are walked at the next hop.

**What this does not prove, and should not claim.** The phone pass and the gate's "a queued send
survives a cold start" need phase 6's navigation and phase 7's Bearer token: until then the bundle
reads as a guest, so a member's send cannot be queued and drained from the APK. The evidence here is
the box: every one of the 27 documents builds within the asset budget, and the eleven new ones paint
their device tier with both origins refused. The bundle budget was raised from 734 files / 31.1 MB
raw / 8.7 MB gzip to the measured build below, deliberately: the eleven documents each compile the
provider stack, and the post document alone carries Markdown and the syntax highlighter. The ceiling
is now 974 files, 51.8 MB raw / 14.45 MB gzip (measured: 51.2 MB raw / 14.29 MB gzip).

### Phase 6 landed (2026-12-14, #2508)

The shell's crossings, Back, deep links and restore now use the two origins the
bundle and the site live on (ADR-0284's conservative crossing):

- **Deep links split by ownership.** `MainActivity.webUrlFor` reads the route
  manifest `native:build` packages beside the documents (`capacitor-web/routes.json`,
  copied from `app-native/routes.json`): an owned route whose document this APK
  carries opens its bundled document — static, dynamic `?__route=`, or the door's
  `?tab=` — and a remote route, or one whose document is not in this build, stays
  on `https://royaraqamia.com`. The `royar://auth` return keeps the live callback.
- **Back returns to the bundled route.** `bundledRootFor` remembers the last
  bundled document committed, so a crossing from `/habitflow` to `/community`
  comes back to `/habitflow`; a cold start on a remote link falls back to the
  bundled root, and the replaced history entry is cleared so a second Back cannot
  step into the site. A WebView that still has the bundled entry uses its own
  history first. The shell's `WebViewClient` also maps a clean local route
  (`/news`, `/quran/2`) back to its built document for reload/Back and for the
  plain anchors a bundled screen still uses; documents address their assets from
  their own directory (`base: '/news/'`), so the clean address keeps loading the
  right chunks. A clean local path with no built document crosses to the live
  origin.
- **Restore lands on the bundle.** The WebView no longer saves its view state
  (`setSaveEnabled(false)`), a restored activity drops the saved view hierarchy
  before the bridge is built and does not replay its old launch intent, so
  reopening after a remote page starts on the bundled root instead of replaying
  the site document.
- **CSP and CORS derive per origin.** `shared/contracts/csp.cjs` builds the policy
  from the document's origin and the live site origin; `vite.native.config.ts`
  injects the bundle's policy as a meta tag in every built document, while
  `next.config.js` keeps the site header from the same function. The CORS
  allowlist and preflight lives only in `proxy.ts` / `backend/transport/cors.ts`;
  the beacon route no longer carries a second copy.
- **The on-device report names each navigation's origin.** The shell records the
  origin (`https://localhost` or `https://royaraqamia.com`) of every committed
  main-frame navigation in a bounded device log and exposes it through
  `RoyShellPerf.navigationOrigins()`. The diagnostics screen and its shared text
  list them; the stored launch beacon keeps its boolean `localOrigin` and no
  hostname or page (ADR-0284).

The phone pass is the owner's: back from `/community` lands on the bundled route,
a link to `/habitflow` opens the bundle, a link to `/community` opens the page,
a reopen after a remote page lands on the bundle, and the on-device report names
the origin each time. The diagnostics panel is opened through `/account`'s
version line (#2507). The box evidence is the unit and source gates plus the CSP
and manifest checks over the built bundle.

### Phase 7 landed (2026-12-14, #2509)

The bundle has a credential the shell holds, because `https://localhost` has no
site cookie jar:

- **Bearer auth seam.** `RoyShellAuth` bridges the WebView to a native
  [Session](../../android/app/src/main/kotlin/com/royaraqamia/app/session/Session.kt):
  the password grant is native through GoTrue, the access token is in memory,
  and the refresh token stays sealed with the Keystore key holder
  (`rr-session-refresh`) and never crosses into page memory. The page's
  `frontend/shared/native-auth.ts` holds only the memory state; a 401 on the
  transport refreshes through one shared native single-flight and replays the
  request once.
- **Provider flow.** `SupabaseOAuth` mints a PKCE pair natively and seals the
  verifier until the return trip. The authorize URL opens in a Custom Tab and
  `royar://auth/callback` is exchanged natively for the pair; the redirect path
  is kept and handed to the document. `/auth/login` and `/auth/error` are bundled
  documents drawn by the site's own components; the other auth routes stay remote
  until their native/OTP flows exist.
- **Token-scoped Supabase.** In the bundle `createClient()` builds a
  `@supabase/supabase-js` client with a custom `accessToken` callback, no cookie
  session and a 401-retrying fetch wrapper, so Realtime and Storage still run on
  an RLS-authorized token.
- **Outbox drain.** `bundle-drain.js` is built beside the documents and loaded
  when the session resolves and again when the radio returns (or in the headless
  drain WebView). It runs the service worker's own `DRAINABLE_PRODUCTS`,
  `drainOutboxes` and sync transports from the bundle origin, so a write queued
  in airplane mode, kept across a cold process and replayed once after
  reconnect uses the same endpoints and idempotency keys as the site worker.
- **CORS and CSP** already answer `https://localhost` with `authorization`
  allowed; the auth documents and drain script were added to the app target and
  the recorded budget was raised to 54.9 MB raw / 15.25 MB gzip (the CI build
  measured 54.30 MB raw / 15.08 MB gzip with them).

The phone pass is the owner's: queue a write in airplane mode, close the
process, restore the radio and confirm exactly one server row for a password
account and a Google account, with the diagnostics report showing the queue
drained. The Keystore key holder is the existing session holder;
[ADR-0285](../adr/0285-the-key-holder-for-at-rest-protection-is-the-shells-keystore.md) records
the decision that makes the bundled sensitive read cache share it, with work order
[#2584](https://github.com/royaraqamia/royaraqamia/issues/2584).

### Phase 5 landed (2026-12-14, #2507)

The account area, the assistant, the marketplace and the plans now have documents: `/account`,
`/account/blocked`, `/account/faq`, `/account/plan`, `/account/links`, `/account/news`,
`/account/memory`, `/assistant`, `/mcp/apps`, `/mcp/apps/[id]`, `/mcp/guide`, `/pricing` and
`/pricing/subscribe`. The bundle carries 41 documents when the phase landed; `/account/memory`
joined afterwards as the seventh account document (#2593), wrapping `MemoryView` in the same frame
and painting offline from the sealed sensitive tier once a copy exists.

**The account screens share one frame.** `app-native/screens/account-frame.tsx` draws the account
layout and footer around the site's own views, so the seven account documents and the site lay out the
same screen. The `/account/submissions` row is gone from `AccountRows` and from the copy source
(web, server and Kotlin twin, with its retired icon) while the page route stays remote for an old
bookmark. The `/account` document mounts `PWAProvider` for `InstallSection`, and the update row's
version line keeps its `data-instrument-secret` marker: seven taps still open `/diagnostics` offline
from the published APK. `PWAProvider` leaves service-worker registration to phase 9 when its origin
is the bundle's. Every document now applies the stored appearance through the exported functions in
`frontend/state/appearance.ts` instead of evaluating the layout's inline script string, which the
bundle's CSP refused as `unsafe-eval` — the site still paints that script before first paint.

**News reads are the device tier.** `NewsPreferences` and `NewsPrivateSources` read through
`useCachedRead` (sensitive, IndexedDB) instead of mount effects, and apply a saved or deleted row to
the cached answer after the server accepts it. `perf/surfaces.json` now records `account-news` as
`device`.

**One catalogue for the plans.** `GET /api/plans/catalog` serves `loadPlanCatalog()` under the same
five-minute edge budget as the pages; `/pricing` and `/pricing/subscribe` keep it under the
`plans:catalog` read. The subscribe document reads the member's own requests through the sensitive
device tier and draws the same guest and open-request panels as the server page, whose markup moved
to `subscribe-panels.tsx`. The bundle has no geo request header, so the phone picker falls back to
the browser's timezone and language.

**Evidence (the box).** All 41 documents build within the raised ceiling of 69.2 MB raw / 18.98 MB
gzip (measured 68.52 MB / 18.79 MB, 1239 files). Chromium at 393 x 852 x 2.75 in Arabic, with
`https://localhost` served from `capacitor-web/` and every read to the site refused, opens every
one of the twelve routes offline: as a guest cold, and as a member after the device tier was seeded
and reopened with no network. The account screen shows no submissions row; the shell user agent's
version line carries the instrument marker, and seven taps on it open the diagnostics matrix offline
with no `/account/submissions` row.

### Phase 8 landed (2026-12-14, #2510)

The three link-reached screens have documents, and the bundle now carries 44:
`/cards/shared/[token]`, `/linksnap/unlock/[code]` and `/verify/[code]`. Each is
a dynamic document whose real path comes through `?__route=`.

- **`/cards/shared/[token]`** paints the deck's last-seen public preview from
  the public snapshot scope, names it as a saved copy with a stale marker, and
  revalidates live behind it. `GET /cards/api/shares/[token]` answers the same
  public projection the page reads, under the same per-address ceiling; a live
  404 (unknown or revoked) clears the copy and draws the missing state, while a
  connection failure keeps the copy with its marker and a retry.
  `perf/surfaces.json` records the surface as `device`, cache `snapshot`.
- **`/linksnap/unlock/[code]`** is the site's `UnlockLinkForm` with nothing
  about the code cached: the shell opens offline and the submit asks the live
  `POST /linksnap/api/unlock`, so a refused or unreachable unlock stays honest.
- **`/verify/[code]`** ships only the shell. `VerifyLiveClient` asks
  `/api/certificates/verify` on every mount and stores no verdict; offline it
  draws the unreachable state ("cannot verify now") instead of a verdict, and a
  revoked or unknown code draws the not-found state. `verifyCertificateAttempt`
  now reads an HTTP 200 `success: false` body through the new
  `requestAnswer` transport seam, so its rate-limit and refusal fields survive.

**Evidence (the box).** All 44 documents build within the raised ceiling of
72.7 MB raw / 19.88 MB gzip (measured 71.96 MB / 19.68 MB, 1287 files).
Chromium at 393 x 852 x 2.75 in Arabic, with `https://localhost` served from
`capacitor-web/` and every site read refused on the offline pass: after one
online visit `/cards/shared/[token]` opens cold with the deck and its «نسخة
محفوظة» marker, `/linksnap/unlock/[code]` opens its form and refuses the
unlock, and `/verify/[code]` refuses any verdict (even with a forged cached
valid snapshot in storage). Online, a revoked/unknown code renders not found
and never «صالحة ومُعتمَدَة», and the document stores no certificate. The phone
airplane-mode pass is the owner's.

### Phase 9 landed (2026-12-14, #2511)

The bundle channel from [ADR-0282](../adr/0282-the-bundle-updates-without-a-native-rebuild.md)
now moves the compiled screens without an APK:

- **The artifact.** `npm run android:bundle` packages `capacitor-web/**` as
  `app-bundle-<version>.zip` with a `bundle.json` manifest (its version, the
  minimum shell version code it needs, and every file's SHA-256) and stamps the
  immutable hash, size, floor, staged rollout and note into
  `public/android/latest.json` beside the APK entry. The bundle version is the
  site version plus a content hash of the compiled app, so it moves with each
  copy change independently of the shell's `versionCode` and stays the same
  across bookkeeping-only commits. An APK cut keeps the published bundle entry
  only when its version matches the APK's built-in `bundle.json`, so a new shell
  never offers an older bundle over its own assets; an APK upgrade also drops
  any bundle installed by the previous shell. The zip is published through the
  same storage bucket and origin rewrite as the APK, and the manual
  `Bundle Release` workflow uploads it, re-downloads and hashes it, then commits
  the manifest (which the site serves only after `Publish origin image`).
- **The native channel.** `ShellBundleStore` downloads with the existing size
  and SHA-256 verifier, extracts into a staging directory, verifies the manifest
  and every file hash, and marks the bundle pending. The next launch promotes it
  and keeps the previous bundle. The bundle's own document signals
  `RoyShellPerf.documentReady()` after its first painted frame; a bundle that
  never confirms is deleted on the next launch and the previous bundle (or the
  APK's own assets) runs again, never the live origin. A shell below the
  bundle's `minShellVersionCode` declines it, and the manifest's staged rollout
  uses the same stable device bucket as the shell release.
- **The background download and the report.** A bundle is downloaded silently
  in the background (a WorkManager job with a `CONNECTED` constraint, plus a
  check when the app opens), verified, and staged for the next launch. Only when
  it is ready does the app ask: «إعادة فتح التَّطبيق» restarts on the new bundle
  at the current route, while «لاحقًا» keeps it for the next natural launch. A
  notification says it is ready when the app is closed. No bundle version is
  shown in the update card, the diagnostics screen or the share text;
  `RoyShellPerf.runningBundle()` still carries it for internal diagnostics.

The box evidence is the unit tests for manifest/zip verification, the boot
revert state machine, the update decision and the origin download route plus the
native-target and release gates. The phone pass is the owner's: publish a bundle,
see the prompt, install it without a native rebuild, confirm the diagnostics
screen names it, then stage a bad bundle and see the previous one running on the
next launch.

### Phase 10's origin migration and skeleton removal landed (2026-12-14, #2512)

The one-time origin migration from [ADR-0283](../adr/0283-the-devices-data-crosses-the-origin-once.md)
runs inside the bundled app:

- **The old-origin hand-off.** The shell checks for old-origin IndexedDB before the first launch and,
  only when it exists, opens `royaraqamia.com/migrate?handoff=1` first. The page uploads as before,
  records its migration ids through `RoyShellMigration`, and returns to `https://localhost`. A fresh
  install has no directory to find and never opens the page.
- **The restore.** Every bundled document checks for pending ids before mounting. If there are any it
  loads `bundle-migrate.js` (built beside `bundle-drain.js` so the ten product schema chains stay out
  of the screen budget), pulls each identity with the bundle's Bearer token where one is needed,
  restores the raw records with `put()` through the product migration chains, and confirms the pull.
  A retry writes the same keys again; nothing duplicates.
- **The cleanup and the refusals.** Only confirmed ids go back to the old origin as `?done=<ids>&handoff=1`,
  where the page confirms again and deletes the identity's databases. An unproven member copy stays at
  the old origin until a sign-in proves it, and is retried on a later launch.
- **The diagnostics row.** The diagnostics screen and its report carry the migration phase, counts,
  completion time and last error (`RoyShellMigration`).
- **The shell chrome.** Every bundled document mounts the site's top nav, bottom tab bar and
  secondary back header (`Navbar`, `BottomTabBar`, `SecondaryHeader`, `NavHistoryTracker`,
  `ViewReturn`, `RouteChangeFocus`) from `AppProviders`, so a member can reach `الحساب` and sign in.
  The bundle's `useRouter()` shim also memoizes its router object: returning a fresh literal per
  render re-ran `SessionProvider`'s session-check effect on every render, freezing the login buttons
  behind a render loop. The recorded bundle budget is now 77.05 MB raw / 21.35 MB gzip across 1721
  files, raised deliberately for the duplicated chrome and the router memo.
- **Skeleton removal.** The launch skeleton, its layout/drawables/colours and the offscreen
  pre-raster flag are deleted with the phase; the launch timeline callbacks stay for the perf
  reports.

**Evidence (the box):** the restore/runner/bridge/client tests (including idempotent restore,
identity refusal, finished-row cleanup and the Android state machine), the native build and the
`check:native-*` gates, and the six Playwright migration-page tests (upload, fresh install,
`?done=`, auto hand-off and bridge cleanup). **The phone pass is
the owner's:** upgrade an installed device with a member row, an undrained outbox write and a guest
row, confirm each arrives once on `https://localhost`, see the diagnostics migration row, and read
the server rows back on the box.

### Phase 10 closed (2026-12-16, #2512)

The owner's airplane-mode pass on the published **1.14.0** (versionCode 21400) closed the
programme's last phone gates. The release carried the fixes the pass found: the Athkar tab reads
its vendored collections offline (#2583); a failed main-frame navigation to the live origin loads
the bundled `needs-connection.html` instead of the blank page, the four non-login auth routes moved
to `remote` with the `check:native-manifest` rule that refuses a bundled pattern without a document
(#2585); and all documents compile in one Vite build under one shared `assets/` directory (#2591),
taking the bundle from 2,864 files / 39.1 MB gzip to 779 / 5.2 MB and the APK to 22.9 MB (under
Supabase Storage's 50 MB free-plan file limit).

The phone evidence, recorded 2026-12-16:

- **Route matrix.** All 44 bundled route patterns opened in airplane mode with their device-tier
  content (door and ten apps, chats, community, profiles, notifications, account, assistant/MCP,
  plans, auth, link-reached shells), each with a screenshot; no blank screen. The remote routes
  tested (`/privacy`, `/auth/signup`) showed the «يتطلَّب الاتصال بالإنترنت» state with retry,
  opened their live page once online, and Back returned to the bundled route.
- **Origin migration.** The diagnostics row read «تم النَّقل · 1 نسخة · 1 سجل» with no error on
  `https://localhost`; the on-device navigation log showed only `https://localhost`.
- **Drain.** A note created in airplane mode, cold-killed and drained after reconnect exists exactly
  once in `public.notes` (id `01a27f88-9ed9-77b7-9b19-2dfe89f3a23f`, created 15:46:29Z,
  `server_updated_at` 15:47:58Z); the diagnostics queue read 0.
- **Diagnostics report.** The report sent from the version-line instrument landed in
  `public.perf_samples` at 2026-12-16 15:49:28Z (`platform=shell`, `local_origin=true`, `shell_ms=89`,
  `content_ms=106`).

### Phase 0 is folded into phase 1 (2026-12-14)

Phase 0's instrument is the screen phase 1 builds, and its decision is the one the plan already
implies, so the phase is closed and its work lands where the target exists
([ADR-0284](../adr/0284-the-crossing-is-chosen-before-it-is-measured.md)). The diagnostics screen
reports `workerStart` and whether the document came from the bundle, beside the launch spans; a
remote route already owes a needs-connection state instead of a blank screen, so a crossing the
worker does not serve costs a cache, not a mechanism. Two things do not follow: the crossing's
origin never enters the beacon's payload, whose contract promises nothing that identifies a page,
and `https://localhost`'s own worker is phase 9's asset question, not phase 6's.

## Evidence

The bar is a cold start in airplane mode, per screen, run on the phone and recorded (screenshot plus
the diagnostics report; the server-side rows are read on the box):

- a bundled route opens and paints its device-tier read with no network and no spinner;
- a remote route opens its page, or its own needs-connection state, never a blank screen;
- a write queued offline drains once, after reconnect, exactly once;
- a deep link to an owned route opens the bundle, and a deep link to a remote route opens the page;
- a published bundle failure leaves the previous bundle running.

`npm run check:visual` no longer applies to the app: there is no second renderer to compare, which is
the whole point of this shape. The Kotlin ports keep their gate, and stay switched off.

## Risks, and what closes each

| Risk                                                 | What closes it                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An entry pulls an RSC-only component                 | The CI graph gate from phase 1; the site already separates server loaders from client views, so the fix is a split, not a rewrite                                                                                                                                                |
| The instrument reaches members                       | It rides the release bundle (the phone's gates read it there) but is never the door and never linked: `check:native-release` refuses an instrument at `/`, it answers `/diagnostics`, and the only entrance is the unlabelled version-line gesture, active inside the shell only |
| Supabase cookies do not exist on `https://localhost` | The auth seam in phase 7 — Bearer plus Keystore; the provider case returns through `royar://auth`, a path the shell already handles                                                                                                                                              |
| Nothing answers CORS for the local origin            | An origin allowlist derived per origin in `proxy.ts` and the route handlers, not a wildcard                                                                                                                                                                                      |
| The WebView restores the last remote document        | Cleared or mapped in phase 6, the same finding the spike wrote down                                                                                                                                                                                                              |
| Bundled screens change at APK cadence                | ADR-0282's channel: a signed bundle artifact with a floor, a staged rollout and a revert                                                                                                                                                                                         |
| The launch still boots Chromium                      | Stated, not hidden: 2.6 s to commit and 4.1 s to first mounted measured on the RMX3195. Bundling removes the network, not the engine                                                                                                                                             |
| The client router loses the web's return             | ADR-0270's records are reused (`ViewReturn`, `nav-history`, the device offset): a return restores the position and the selected app, a cold load starts at the top                                                                                                               |
| The update strands a queued write or a guest's rows  | The origin migration (#2514) runs before the cutover is offered; the old origin's copy is kept until the pull confirms                                                                                                                                                           |

## What this does not decide

- **iOS.** Nothing here is shared UI beyond the same React tree.
- **The Kotlin ports' fate.** They stay compiled and off. Deleting 79,521 lines is a decision for
  after the cutover, not part of it.
- **Retiring `docs/mobile/parity-plan.json` and `screens.json`.** They remain the record of the ports
  and the gate that measured them; this document is the work order for what ships.
- **The token's exact shape.** Phase 7 implements it; the contract is `shared/contracts`, as always.
