# The edge cache and the warm window

Measured on the live site on 2026-11-14, before the Cache Rules existed:

```text
/                    cf-cache-status: DYNAMIC
/community            cf-cache-status: DYNAMIC
/_next/static/*.js   cf-cache-status: HIT
```

Cloudflare caches the hashed assets by default and nothing else. The public documents already carry
`s-maxage` (ADR-0175), so a Cache Rule is the only missing piece — without it every pageview is a
render on the 0.1-CPU Render origin.

The rules live in the dashboard, not in this repository. `npm run check:edge` is their regression
test, so a deleted or widened rule is a failing command rather than a slow site.

## The rules

Cloudflare dashboard → **Caching → Cache Rules → Create rule**. For each rule the settings are the
same: **Cache eligibility: Eligible for cache**, **Edge TTL: Respect origin TTL**, **Browser TTL:
Respect origin**. Do not enable "Cache Everything" over the zone: the member's feed is authenticated
HTML and is `private, no-store` for a reason (ADR-0176).

### 1. Public documents

Expression:

<!-- edge-documents:expression:start -->

```text
(http.request.method eq "GET" and (http.request.uri.path eq "/" or http.request.uri.path in {"/app-info" "/athkar" "/athkar/evening" "/calculator" "/cards" "/chats" "/chats/start" "/community" "/habitflow" "/mcp/guide" "/migrate" "/news" "/notes" "/pricing" "/privacy" "/quran" "/rates" "/scan" "/security" "/spendtrack" "/terms" "/verify"} or (starts_with(http.request.uri.path, "/community/") and not starts_with(http.request.uri.path, "/community/following")) or (starts_with(http.request.uri.path, "/quran/") and not starts_with(http.request.uri.path, "/quran/api/")) or starts_with(http.request.uri.path, "/verify/")))
```

<!-- edge-documents:expression:end -->

<!-- edge-documents:table:start -->

| Path                 | What it is                                                     | Origin TTL  |
| -------------------- | -------------------------------------------------------------- | ----------- |
| `/`                  | the door, prerendered; every `?tab=` variant is the same shell | 1 h         |
| `/pricing`           | static documents                                               | 1 y / 5 min |
| `/privacy`           | static documents                                               | 1 y / 5 min |
| `/security`          | static documents                                               | 1 y / 5 min |
| `/terms`             | static documents                                               | 1 y / 5 min |
| `/app-info`          | static documents                                               | 1 y / 5 min |
| `/habitflow`         | the product roots, data-free prerendered shells                | 1 y         |
| `/spendtrack`        | the product roots, data-free prerendered shells                | 1 y         |
| `/quran`             | the reader root, prerendered                                   | 1 y         |
| `/notes`             | the product roots, data-free prerendered shells                | 1 y         |
| `/cards`             | the product roots, data-free prerendered shells                | 1 y         |
| `/calculator`        | the internal calculator root, a data-free prerendered shell    | 1 y         |
| `/quran/<surah>`     | static surah pages                                             | 1 y         |
| `/quran/page/<page>` | the mushaf page reader                                         | 1 y         |
| `/athkar`            | the athkar root, static collections                            | 1 y         |
| `/athkar/evening`    | the evening athkar collection                                  | 1 y         |
| `/chats`             | the conversation list, a data-free prerendered shell           | 1 y         |
| `/chats/start`       | the public visible-directory picker (ISR)                      | 5 min       |
| `/community`         | the public hub (ISR)                                           | 5 min       |
| `/community/<slug>`  | published posts (ISR)                                          | 5 min       |
| `/news`              | the news reader                                                | 1 y         |
| `/rates`             | the rates reader, refreshed hourly                             | 1 y / 1 h   |
| `/verify`            | public certificates                                            | 1 y         |
| `/verify/<code>`     | public certificate codes                                       | 1 y / 1 min |
| `/scan`              | the product roots, data-free prerendered shells                | 1 y         |
| `/mcp/guide`         | static documents                                               | 1 y / 5 min |
| `/migrate`           | the one-time origin hand-off page, static                      | 1 y         |

<!-- edge-documents:table:end -->

Four boundaries are deliberate:

- `/community` is matched exactly, and the `/community/` prefix excludes `/community/following` —
  the member's own feed is per-viewer and `private, no-store` (#2045). `/community/explore` is a 308
  to the hub and is not listed.
- the `/quran/` branch excludes `/quran/api/`; everything else under it is public bytes.
- `/quran`, `/athkar` and `/scan` are matched **exactly** and cached as their own 200 documents
  (#2666). `/quran` and `/athkar` used to be 307s to `/?tab=/quran` and `/?tab=/athkar`; both
  roots now prerender, and `/scan` ships no public child routes, so no `/scan/` prefix is listed.
  The `/quran/` branch still excludes `/quran/api/`; `/athkar/evening` is matched exactly, like its
  root.
- `/chats` and `/cards` are matched **exactly**, never as prefixes. The chats surface ships four
  documents and only two are public: `/chats/[id]` is the member's thread and `/chats/new` is the
  composer whose `?to=` names a person, so a `/chats/` prefix would store one viewer's conversation
  frame for the next. `/cards/[deckId]`, `/cards/[deckId]/review` and `/cards/shared/<token>` are the
  same shape — an address that names content is not a document the edge mints. Both boundaries are
  rows in `perf/surfaces.json` (`edge: public`, `private` or `never`), which is what
  `npm run check:surfaces` reads; that replaced three hand-kept copies (#2451, ADR-0187's
  2026-12-13 amendment).

The rows above and the expression are generated from the `edge: public` rows of
`perf/surfaces.json` and their explicit prefix exceptions by `npm run check:surfaces -- --write`;
`npm run check:surfaces` fails when either block drifts from the matrix. The table in
`docs/specs/surfaces.md` is the same decision rendered, and `npm run check:surfaces` also fails when
a route marked `public` is not probed by the verifier below, when a probed path has no verdict, when
a `public` row describes a route that cannot prerender, and when a `never` row is a `force-static`
document or has no redirect, per-address/request screen, form or explicit source-backed reason. A
new public route joins the Rule 1 projection automatically (#2729).

### 2. Optimized images

```text
(http.request.method eq "GET" and starts_with(http.request.uri.path, "/_next/image"))
```

Next's optimizer sets a one-day minimum TTL (`minimumCacheTTL` in `next.config.js`); a rule makes
Cloudflare the cache instead of the origin's `sharp` pipeline.

### 3. Versioned APKs

```text
(http.request.method eq "GET" and starts_with(http.request.uri.path, "/android/") and ends_with(http.request.uri.path, ".apk"))
```

The filename carries the version and the bytes never change, so this is safe to keep at the edge for a
year: a new release is a new URL, never a cache-bust. It is the one large file the site serves (17.5 MB
in 1.9.0), and an update nobody can download quickly is not an update.

The origin answers it from its own streaming route (`app/android-download/[file]/route.ts`, reached
through the `/android/:file(.*\.apk)` rewrite), and that is the whole reason the rule can work. Until
2026-12-13 the rewrite pointed straight at the storage object, and the object came back with the
bucket's `Set-Cookie` (`__cf_bm`, `Domain=supabase.co`) — Cloudflare never stores a response that sets a
cookie, so the rule stored nothing and every install was paid by the origin and by Supabase's egress.
A response-header transform cannot rescue that: the cache decision reads the origin's headers before
the transform applies. The route now answers with `public, max-age=31536000, s-maxage=31536000,
stale-while-revalidate=86400, immutable` and no header the bucket invented (#2451, ADR-0047's
amendment).

The verifier follows `/android/latest.json`'s `apkUrl` rather than naming a version, so a new release is
covered the moment its manifest lands.

### 4. Public API reads

<!-- edge-api:expression:start -->

```text
(http.request.method eq "GET" and (http.request.uri.path eq "/api/rates/board" or http.request.uri.path eq "/api/rates/series" or http.request.uri.path eq "/api/community/index" or (starts_with(http.request.uri.path, "/api/community/") and not ends_with(http.request.uri.path, "/") and not (substring(http.request.uri.path, 15) contains "/") and not http.request.uri.path in {"/api/community/comments" "/api/community/engagement" "/api/community/following" "/api/community/media" "/api/community/members" "/api/community/posts" "/api/community/presence" "/api/community/search" "/api/community/sync"}) or http.request.uri.path eq "/api/plans/catalog" or http.request.uri.path eq "/api/consultation/packages" or http.request.uri.path eq "/api/training/cohorts" or http.request.uri.path eq "/api/athkar" or http.request.uri.path eq "/api/version" or (starts_with(http.request.uri.path, "/api/u/") and not ends_with(http.request.uri.path, "/") and not (substring(http.request.uri.path, 7) contains "/")) or http.request.uri.path eq "/api/media/optimize"))
```

<!-- edge-api:expression:end -->

The same "respect origin, bypass if absent" setting makes the rule harmless for a path that forgets
its `s-maxage`: it simply is not cached. The reads above opt in explicitly:

<!-- edge-api:table:start -->

| Path                         | Who reads it                                  | `s-maxage` | Vary   |
| ---------------------------- | --------------------------------------------- | ---------- | ------ |
| `/api/rates/board`           | the rates tab and the app's converter         | 300        |        |
| `/api/rates/series`          | the rates tab and the app's converter         | 300        |        |
| `/api/community/index`       | the public hub, cursor pages included         | 300        |        |
| `/api/community/[slug]`      | the app's post screen (published post only)   | 300        |        |
| `/api/plans/catalog`         | the app's plans screens, one public catalogue | 300        |        |
| `/api/consultation/packages` | the booking page                              | 60         |        |
| `/api/training/cohorts`      | the apply form                                | 300        |        |
| `/api/athkar`                | the shell, once per open tab                  | 86400      |        |
| `/api/version`               | the shell, once per open tab                  | 60         |        |
| `/api/u/[username]`          | the app's profile screen (public row only)    | 60         |        |
| `/api/media/optimize`        | the community cards, profiles and chat marks  | 604800     | Accept |

<!-- edge-api:table:end -->

The expression and table are generated from `perf/edge-api.json` by
`npm run check:surfaces -- --write`; `npm run check:surfaces` fails when a public `/api/` GET route
answers a shared cache — by calling `publicEdgeCache()` or by emitting `s-maxage`/`CDN-Cache-Control`
itself — without a manifest row and probe, or when either block drifts from the manifest (#2570,
#2693). The expression avoids `matches` (which needs a Cloudflare Business plan): the post and profile
reads use `starts_with`, `not ends_with "/"` and a slash-free `substring` to match one path segment,
and the post route's `exclude` set names every non-public static sibling
(`/api/community/comments`, `engagement`, `following`, `media`, `members`, `posts`, `presence`,
`search`, `sync`) so the rule never widens to a `/api/community/` prefix. The single segment siblings
answer `no-store`, so Respect origin TTL bypasses them too, and `npm run check:edge` probes the private
ones on the private side. Rows marked `probe: false` record a read whose origin answer carries no
`s-maxage` today, so Respect origin TTL leaves it uncached and `check:edge` does not probe it.

`/api/media/optimize` is the stored-image optimizer every community cover, avatar and chat mark draws
through. Its URL is minted from a stored object, so the manifest row gives `sampleFrom: "/community"`
rather than a fixed path and `npm run check:edge` discovers the first emitted `/api/media/optimize?...`
URL on the hub and probes it as an image (#2693). Its response negotiates JPEG, WebP or AVIF from
`Accept` and sends `Vary: Accept`; in the Cache Rule that matches it, enable **Vary** for `Accept` with
**normalize** so each negotiated format is its own cache key instead of serving an AVIF/WebP variant to
a client that asked for JPEG. The manifest row's `vary` column is the declaration that the dashboard
rule must keep; `npm run check:surfaces` fails if it drifts from the generated table.

`/api/news/board` is deliberately **not** in the list: its body is shaped by the reader's plan
(visitor one card, Free five, Pro fifty — ADR-0093), so it answers `no-store` and must keep doing so.
The profile page (`/u/**`) is also not here — it renders the viewer's follow state; only its API
sibling is public.

## What must never be cached

- `/account/**` — the account area's shells (`/account`, `/account/faq`, `/account/plan`,
  `/account/submissions`, `/account/news`, `/account/links`) are data-free documents, but the area is
  the member's and `next.config.js` gives the whole subtree `private, max-age=0, must-revalidate`.
  Keeping them private is what makes a future account page safe by default, and it is the posture the
  public rule already assumes by not matching `/account`. It is deliberately **not** `no-store`: that
  orders every cache — including the device's own service-worker cache, which is the one that has to
  keep the offline shell from #448 up to date — to forget the document (#1985).
- `/community/following` — the member's feed (`force-dynamic`, `private, no-store`).
- `/chats/[id]`, `/chats/new` — the thread and the composer. The list (`/chats`) and the picker
  (`/chats/start`) are public documents in rule 1; these two are not, and `/chats/new` carries
  `private, max-age=0, must-revalidate` in `next.config.js` so its build-time `s-maxage` stops
  promising a shared cache the rule refuses.
- `/notifications`, `/admin/**`, `/auth/**` — signed-in surfaces (`private, no-store`).
- `/u/**` — the profile renders the viewer's follow state into the HTML (`force-dynamic`).
- `/mcp` and `/mcp/*` — the MCP endpoint; tools and streams.
- `/api/**` — except the explicit reads in rule 4; every other route authenticates itself or answers
  `no-store` (the API cache-posture contract in `scripts/__tests__/api-cache-contract.test.ts` keeps
  that true).
- `/sw.js`, `sw-*.js`, `/manifest.json` — `no-store` / `no-cache` by design.
- `/android/latest.json` — the update manifest must be re-read on every visit.

`/account` used to be the area's one contradiction: its document was a static shell
(`<AccountView />`), Next marked it `s-maxage=31536000`, and the edge answered `DYNAMIC` because the
public rule did not match it. The member's data arrives from `/api/me`, which stays `private,
no-store`. The header now agrees with the rule: the subtrees above are in the private list, so a path
under `/account` is never covered by a widened public pattern. The gate reads that as one contract —
a private path whose header promises `s-maxage` or `public` fails even while the edge refuses to
store it.

The first version of that fix used `private, no-store` and read as one posture when it was really
two: `private` is the shared-cache half, and `no-store` also emptied the subtree out of the device's
own worker cache. A document a previous build had written there could then never be replaced — the
worker served it before the network, and the new answer was refused — so the account pages kept
showing the build that cached them, on every device that had visited them, for everyone but a private
window (#1985). `private, max-age=0, must-revalidate` keeps the edge out and keeps the device copy
replaceable; the worker additionally deletes an entry whose revalidation it may no longer store, so a
future header change cannot strand one again.

A response that carries `Set-Cookie` is never cached by Cloudflare, and the public documents are
cookie-free on purpose (ADR-0176). That is the second line of defence, not a licence to widen a rule.

## The warm window

Render spins a Free web service down after **15 minutes** without inbound traffic and takes about a
minute to start. With 5–10 people online, the quiet gaps are real, so the first visitor after a gap
waits. `workers/warm/` is a Cloudflare Worker with a free Cron Trigger that requests
`/manifest.json` every five minutes through the active hours. It has no route: it cannot receive
web traffic, only wake the origin.

The 750 free instance-hours are a budget, and the window decides how much of it the warm worker
spends:

| Window (Baghdad) | UTC         | Hours/day | Instance-hours/month |
| ---------------- | ----------- | --------- | -------------------- |
| 08:00—24:00      | 05:00—21:00 | 16        | ~480                 |
| 10:00—22:00      | 07:00—19:00 | 12        | ~360                 |
| 24/7             | 24/7        | 24        | ~720—744             |

The config ships the 16-hour window. Shorten the cron in `workers/warm/wrangler.jsonc` to the
12-hour one if the origin needs the free hours elsewhere; the arithmetic is the table above.

```bash
cd workers/warm
npx wrangler@latest login   # once per machine
npx wrangler@latest deploy
```

Verify in **Workers & Pages → royaraqamia-warm → Triggers**, or with `npx wrangler tail`.

The Worker is a separate deployment from the site on purpose: it must keep running when a Render
deploy is in flight. It is not wired into CI, because deploying it needs a Workers-scoped Cloudflare
token that nothing else uses.

## The verifier

```bash
npm run check:edge                       # production
npm run check:edge -- --base https://…   # a preview
npm run check:edge -- --json             # machine-readable
```

The live probe is read-only and targets the deployed origin, so it runs on a
schedule and by dispatch rather than on pull requests:
`.github/workflows/edge-cache.yml` runs `npm run check:edge` daily and fails the
job on any `FAIL public <route> ... DYNAMIC`.

It requests every public path twice (the first request is what fills the edge), requires the second
answer to be `HIT` or `REVALIDATED`, checks one real `/_next/static` chunk, one optimized image, the
signed APK the current manifest names, the concrete samples in `perf/edge-api.json`; then it asserts
that `/account`, `/account/faq`, `/account/plan`, `/account/submissions`, `/account/news`,
`/account/links`, `/community/following`, `/chats/<id>`, `/chats/new?to=<handle>`, `/notifications`,
`/admin`, `/api/me`, `/api/notifications`, `/api/community/following`, `/api/community/members`,
`/api/community/search`, `/api/community/sync` and the profile page itself are **not** served from
the edge — that the account shells, the feed, the chats thread and composer and the profile say
`private`, that the community API siblings keep `no-store`, and that no private path promises a
shared cache with `s-maxage` or `public`.

It cannot prove the signed-in case: `/api/me` answers 401 when the script has no cookie, and the
account shells answer the same 200 to everyone because their data arrives on the client. The header
assertion is the invariant that carries it. For a real signed-in check, use the browser tool against
the deployed site.

## Order of operations

1. Create the four rules above.
2. Run `npm run check:edge`. A first request after a deploy can be `MISS`; the script's second
   request is the answer.
3. Deploy the Worker and confirm a trigger fires.
4. After every deploy the purge empties the cache (ADR-0177); the first visitor refills it. If a
   public page looks stale, run `check:edge` to see whether the rule is still matching.
