# Server-owned constraints stay online-only

Offline-first has a boundary: some operations are only meaningful against a live server. We decided
that the **Media Downloader** (needs an external provider), **rate refresh** (needs live feeds),
**MCP**, all **Admin** operations, **sign-in/sign-up** (Turnstile + OTP) and **Web Push** remain
online-only, each with an explicit "needs connection" state rather than a silent failure. (What
"rate refresh" means here — the server's refresh, not a control on the rates board — is settled by
the [2026-10-18 amendment](#amendment-2026-10-18-the-board-has-no-refresh-control).)

The sharpest case is **Consultation Booking**: it reserves scarce Availability Slots and needs a
live conflict check, so an offline booking could silently collide. It therefore stays online-only,
even though the non-inventory lead forms — Training Application, Project Request, Retainer inquiry —
do queue offline, because a queued lead loses nothing an operator cannot reconcile.

## Considered Options

- **Queue Consultation Bookings offline.** Rejected: two devices can queue the same slot, and the
  loser only finds out after the fact — an inventory bug disguised as a feature.
- **Cache rates as owned data and let the client refresh.** Rejected: the client cannot fetch the
  external feeds; it may only _display_ the last snapshot read-only.
- **Queue auth/OTP offline.** Rejected: Turnstile and OTP are inherently server-side.

## Consequences

The boundary is documented so a future reader does not "fix" these into offline support. Each
online-only surface gets a distinct, legible offline state; the sync-status UI (ADR-0027) is shared
across them. Reading cached last-known values (e.g. the last Rate Snapshot) is still allowed — it is
_writing_ and _refreshing_ that remain online-only.

## Amendment (2026-10-18): the board has no refresh control

The decision above names **rate refresh** among the online-only surfaces, and a `RatesRefresh` button
once carried that "needs connection" state in the rates header. It was dropped from
`app/rates/page.tsx` on 2026-10-11 and left behind as dead code — imported nowhere, with only its own
unit test for company — and #333 resolved that by deleting it rather than wiring it back.

The reason is this ADR's own rejected option: the client cannot fetch the external feeds, so a control
in the header could only re-render the Rate Snapshot the server already holds. `router.refresh()` does
not bypass the `unstable_cache` entry in `backend/loaders/rates.ts`, so for up to an hour the button
returned a byte-identical board with no acknowledgement of the press — the silent failure this ADR
exists to remove, wearing a control.

**Refreshing stays server-owned.** The authorized refresh route (the cron's entry point) and
`loadRatesBoard`'s refresh-on-read once the snapshot passes three hours, both bounded by the one-hour
cache, are the only things that move the board. The page reports the snapshot instead of offering to
fetch it: the provider quote date, and the «قد تكون البيانات متأخِّرة» badge when the snapshot is past
the staleness bound (ADR-0011).

**The offline state stays explicit, and stays shared.** Rates renders read-only behind the site-wide
`ConnectivityIndicator`, which announces «غير متَّصل» and how old the cached copy is (ADR-0027), so
nothing fails silently. `e2e/public-offline.spec.ts` holds the absence of a refresh control as the
design, not as an accident.

## Amendment (2026-10-20): the state lives where the action is attempted

[#368](https://github.com/royaraqamia/royaraqamia/issues/368) applied this ADR to auth, admin and MCP
surface by surface, and settled the rule the wording left open: **a surface shows its own state
wherever a user can attempt a server action from a document already on screen. The `/offline`
document answers a document request that cannot be served at all — it is not the state of a page that
is already open.**

The distinction matters because the worker can only speak for documents. Once a page is running, a
failed request is the page's own event, and handing that failure to a navigation fallback is neither
possible nor honest.

| Surface                                                                                 | Decision                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/auth/**`                                                                              | **In-form state.** Login, sign-up, OTP, reset and update each render the shared `NeedsConnection` inline when the submit never reached the server, because the message the transport writes («تعذّر الاتصال…») is otherwise shown in the same red banner as a wrong password. The auth documents stay never-cached, so a cold offline request still gets `/offline`. *(That                                            |
| became "the shells ride the SWR cache" on 2026-10-21, #447 — see the amendment below.)* |
| `/admin/**`                                                                             | **`/offline` for the document; in-page state for the reads.** The console's guard (`identity.resolveAdmin`) answers on the server, so a cached admin document could not authorize itself and must not be served. Inside a live page, the user picker, the certificate list and the certificate editor now name a failed read and offer its retry instead of showing an empty picker, an empty table or an empty form. |
| `/mcp/connect`                                                                          | **In-page state.** The approve/deny pair is a server POST that mints the authorization code; offline it is replaced by `NeedsConnection` rather than submitting into a browser error page.                                                                                                                                                                                                                            |
| `/mcp/guide`                                                                            | **`/offline` for the document.** The page is static instructions with no server action and nothing to lose, so there is no in-page state to show. It stays inside the `/mcp` never-cache prefix, which exists for the consent route.                                                                                                                                                                                  |
| `/account/connected-apps`                                                               | **In-page state.** A failed read caused by an unreachable server renders `NeedsConnection` with the retry; a server-answered failure keeps the ordinary error card, since those are different statements.                                                                                                                                                                                                             |

The shared presentation is still `frontend/ui/shared/needs-connection.tsx`, which grew an `inline`
variant for the form and picker cases; the title and vocabulary do not change between variants.

## Amendment (2026-10-21, #447): the auth shells ride the cache; the actions stay online-only

The row above said the auth documents stay never-cached so a cold offline request gets `/offline`.
Phase 0 of the offline-first roadmap reverses exactly that half: the auth _documents_ are static
client pages — nothing account-bearing is rendered into them, and the sign-in state machine is all
client-side — so `/auth` left the worker's never-cache list and its shells now ride the same
stale-while-revalidate cache as the public content. An offline reload of `/auth/login` paints the
form instead of the offline page. The install-time shell precache picks them up with every other
prerendered public shell (ADR-0071), and sign-out keeps them like it keeps those.

What has not moved is the boundary this ADR is named for. Sign-in, sign-up, OTP, reset, password
update and the Google handoff are server actions — Turnstile and Supabase cannot be answered from a
cache — so the forms keep their inline `NeedsConnection` state when the submit never reached the
server. The auth APIs keep their never-cache prefixes (`/auth/api`, and `/auth/callback` for the
OAuth code exchange), so a session read never lands in shared Cache Storage. "Server-owned
constraints stay online-only" narrowed to the network call; the page that shows the call no longer
has to be unreachable to get there.

## Amendment (2026-10-21, #448): the account shells ride the cache; the account data keeps the never-cache prefixes

The same surgery as the auth shells above, one subtree over: every `await cookies()`/`await
headers()` call in `/account`'s own code is gone. The layout's shell-version read (ADR-0046)
moved into `AccountFooter`, the client component that displays it; the four guarded children
(`/account/submissions`, `/account/links`, `/account/connected-apps`, `/account/posts`) dropped
their server-side `requireAuth` — the session provider already guards network failure as "never
a logout" — and the one page that rendered server data into an RSC payload (`/account/posts`)
now reads the signed-in member's own published posts through the new never-cache `/api/me/posts`
seam. `/account` left the worker's never-cache list and its shells ride the same
stale-while-revalidate cache the public content does: an offline reload of a visited account
route paints the account chrome instead of `/offline`, and the install-time precache picks the
shells up (ADR-0071).

What holds the boundary where it always was: the read seams under the subtree (`/api/me`,
`/api/notifications`, the intake and consultation `/api` groups) keep their never-cache prefixes,
so a cached response can never carry one user's rows to the next user of the same browser — the
cached documents and RSC payloads carry no account fragments at all. The views keep three
answers apart: a guest is pointed at sign-in in place (the prompt the account front page has
always shown), an unreachable server renders the shared `NeedsConnection` with its retry, and a
genuinely empty feed renders the empty state. To make that last split possible the account views'
API getters (`getMyRetainers`, `getMyProjectRequests`, `getMyTrainingApplications`,
`getMyConsultationBookings`, `getMyPosts`) now throw a failed read instead of converging it to an
empty list — the shape the admin and MCP reads already had, and the reason a never-cached page
does not show «لا توجد…» while the radio is off.

Hygiene is unchanged by construction: sign-out still plays `PURGE_ACCOUNT_CACHES` and session
expiry still purges on its way to `/auth/login?session_expired=1`. The cached shells join the
precached set sign-out keeps, exactly like the auth shells — they are the same data-free kind of
document.

## Amendment (2026-10-21, #450): the last two shells, and the consent document that stays a network read

The `/mcp/guide` row above is reversed; the rest of the table stands.

`/downloader` and `/consultation/book` were the last two `force-dynamic` user-facing pages, and
neither needed to be. The downloader's link inspection was always a client call, and the booking
page's package list is the read `useBookingFlow` already performs when it is handed no initial list.
Both are now static, data-free documents — the booking page's optional sign-in hint comes from the
session provider instead of `getOptionalUser` — so the worker caches and precaches them (ADR-0071).
What this ADR owns does not move: the downloader disables its submit and names the connection while
the browser is offline, and the booking flow keeps the availability and package failure states with
their retries and refuses to queue a slot. `/api/consultation` and `/api/downloader` stay
never-cache.

`/mcp/guide` leaves the `/mcp` never-cache prefix, because that prefix was protecting the protocol
endpoint and the consent document, not a document of static instructions. `/mcp` is now an exact
entry, and `/mcp/connect` (which covers `/mcp/connect/consent`), `/mcp/authorize`, `/mcp/register`,
`/mcp/revoke` and `/mcp/token` keep their own prefixes.

`/mcp/connect` itself stays a network document, and this amendment records that as the decision
rather than as a gap left behind. It renders the client asking for the grant, so it is data-bearing;
its URL carries `client_id`, `redirect_uri`, `code_challenge` and `state`, so a precached bare path
cannot answer it; and the grant is a server POST that re-validates all of it before minting a code.
A cached shell would either show the wrong client's consent chrome or answer nothing, and neither is
better than the in-page `NeedsConnection` state #368 already put there. `/offline`'s remaining doors
are therefore a brand-new install's first hit with no network, `/admin`, and this consent document.

## Amendment (2026-10-26, #555): the non-goal narrows from "no offline" to "no offline writes"

The Consequences section already said that reading a cached last-known value is allowed, and that
writing and refreshing are what stay online-only.
[#555](https://github.com/royaraqamia/royaraqamia/issues/555) widened that reading half to the
**rows a public surface rendered**, and this amendment records the line it stops at.

A public digest, a Community feed page, a rates board, a certificate and a profile are the same rows
for every reader and are already visible to a signed-out visitor, so a device that saw them may show
them again with the radio off. They live in the public scope of the snapshot store
(`public:<route>`: identity-free, bounded, versioned, kept across a sign-out). The surface names the
staleness rather than hiding it, and every affordance _inside_ a snapshot is disabled: a filter, a
compose box, a react button, a propose-a-source form and the verify check are reads or writes that
need the server, and a snapshot that did not say so would be the silent failure this ADR exists to
remove. A snapshot never queues anything; the Outbox is not involved.

What does not move: **account-scoped content**, **any response marked `no-store` or `private`** (the
snapshot writer reads the response's own header), and anything under the worker's never-cache
prefixes. A reader's own digest (ADR-0079) is `no-store` by construction and is therefore never
recorded — offline it answers with the connection state like every other server-owned read.

So the non-goal reads: server-bound **writes** stay online-only, and a server-bound **read** may show
its last-seen public rows, marked stale and read-only. Consultation Booking, auth, admin, MCP, rate
refresh and Web Push are unaffected: none of them was a read.

## Amendment (2026-10-27): the site-wide offline pill is retired

The [2026-10-18 amendment](#amendment-2026-10-18-the-board-has-no-refresh-control) left Rates' offline
state with the site-wide `ConnectivityIndicator`, and the
[2026-10-26 amendment](#amendment-2026-10-26-555-the-non-goal-narrows-from-no-offline-to-no-offline-writes)
gave every public surface its own staleness line. The chrome-level pill is now gone, and this records
where the statement it carried lives instead.

It spoke for the whole document tree from a fixed line above the tab bar, repeating what the surface
beneath it already said: the rates board's staleness badge, News' saved-copy line, Community's
snapshot marker, each product's `SyncStatusPill`. Its one unique half — how old the cached copy was —
went with it, and the route-freshness store that fed it (`frontend/shared/content-freshness.ts`) is
deleted rather than left as dead code.

What does not move: a server-bound action still names the connection where it is attempted
(`NeedsConnection`, per the [2026-10-20 amendment](#amendment-2026-10-20-the-state-lives-where-the-action-is-attempted)),
and a cached public read still says it is a saved copy. `e2e/public-offline.spec.ts` now pins that
surface-level copy instead of the pill.

## Amendment (2026-10-30): a miss is answered by the shell or by nothing

The `/offline` document and the inline "not available offline" card are withdrawn. A navigation the
worker has no copy of is still answered with the nearest cached ancestor shell at the requested URL
(#490), but it now paints silently: nothing is recorded about the swap and the app draws no notice.
When no ancestor is cached � a brand-new install's first hit with no network, or a never-cache
surface such as `/admin` and the MCP consent document � the worker answers a plain 503 and the
browser shows its own offline error. The app has no screen of its own to put there.

What does not move: a **server-bound action** attempted from a document already on screen still
names the connection where it is attempted (`NeedsConnection`), and a cached public read still says
it is a saved copy. Those are failures of a specific control or read, not a replacement document,
and they are unaffected. The offline-serve beacon keeps counting the misses (ADR-0074's
2026-10-30 amendment); `offline-route-card.tsx`, `prefix-serve.ts` and `app/offline/` are deleted
rather than left unused.

## Amendment (2026-11-13): a never-cache navigation waits, because there is nothing to choose

The three-second navigation deadline (#447, ADR-0031's earlier amendment, `NAVIGATION_TIMEOUT_MS`)
was applied to every navigation, including the ones this ADR keeps online-only. On that path the
rule has no alternative to pick: there is no cached shell, so the "graceful" answer it selects is
`new Response('Offline', { status: 503 })` — a page that says the network is gone when the only true
statement is that the server is slow. Measured on the free instance on 2026-11-13, `/mcp/authorize`
took **3.52s** cold (0.92-1.33s warm) against the 3s deadline, and `/auth/callback` sampled 1.61s and
**3.31s**. The symptom was reported as a service-worker bug on the MCP consent screen: a browser
showing the word "Offline" at `royaraqamia.com/mcp/authorize` while the origin was healthy, and the
same URL rendering the consent page the moment the worker was unregistered.

So the deadline now applies only where it can choose something better — a navigation with a cached
shell, which still paints instantly and still bounds a cold load to three seconds. A navigation to a
never-cache path (`/admin`, `/auth/callback`, `/mcp/authorize`, `/mcp/connect`) makes its request
and waits for the answer, taking the navigation preload when the browser made one (#492). The plain
503 stays exactly as it was defined above: the answer to a request that **failed**, reported through
`online-only-offline`, not to one that is merely slow. `online-only-deadline` is retired with the
rule that produced it; the enum keeps the value because a worker already on a device keeps sending it
until the next release reaches that device.

A redirect is the case that made this visible and it is worth naming: `/mcp/authorize` answers 307 to
the consent page, and a worker cannot improve a redirect hop — it has nothing to cache and nothing to
paint. A slow 307 must reach the browser to be followed; a synthetic 503 in its place breaks the
handshake with no error a user could act on.

### Amendment (2026-11-13, #1370): and where the shell it would serve is the wrong one

The same rule, read one step further: a document navigation has a shell to fall back to only when that
shell may answer it. A screen that belongs to one viewer — `/community`, `/u/<handle>` and its private
follow lists — has none (`isPerViewerRoute`, [ADR-0071's #1370 amendment](0071-the-public-route-shells-are-precached.md)),
and the ladder's homepage is not a substitute for either. The deadline therefore enters only when
`cachedFallback` returns something; with nothing to choose, the navigation waits for the origin, which
is exactly what this amendment says about the never-cache path.

`navigation-deadline` consequently no longer counts a document. It survives for a flight payload, which
has no fallback either and is still cut at the deadline so the router can fall back to a full document
load; a document that fails reports `navigation-offline`, and one answered by an ancestor reports
`navigation-prefix` (ADR-0074).

## Amendment (2026-11-28, #1985): `private` is not `no-store`, and a copy the server withdrew is deleted

The account subtree left the edge cache by answering `private, no-store`. The shared half was right
and the storage half was the bug: `no-store` forbids every cache, including Cache Storage, which is
this device's own copy and the only one the offline account shell has (the [2026-10-21
amendment](#amendment-2026-10-21-448-the-account-shells-ride-the-cache-the-account-data-keeps-the-never-cache-prefixes)).
`isCacheable` read `private` as a ban too, so both layers agreed to hold nothing while a third one
kept answering: the entry a previous build had written. Stale-while-revalidate returns a cached copy
before the network, and a response the worker may not store could never replace the entry it found.
Every device that had opened `/account` kept that build's document; a private window, with no Cache
Storage, was the only place the current one showed.

`private` now means what HTTP says — not in a _shared_ cache. `no-store` and `no-cache` keep their
meaning, and the subtree answers `private, max-age=0, must-revalidate`: the edge still refuses it
(`check:edge` asserts that), and the device copy is refreshed like any other shell.

The second half is the invariant this amendment buys: a revalidation the worker may not store deletes
the copy it could not replace, and the idle route refresh drops an entry whose route has left the
cache. One build's document answering until the cache is cleared by hand stops being a state this
policy can reach — for the next route that changes posture as well as this one.

## Amendment (2026-12-13): a bundled screen paints a snapshot, never a verdict

[ADR-0281](0281-the-android-app-ships-the-bundled-web.md) ships the member screens inside the APK, so
this boundary is now drawn per screen rather than per app, and two lines need saying out loud.

**A cached snapshot stays allowed, and rates are the case.** This ADR already permits reading a
last-known value; the bundled `/rates` makes that the default: paint the last Rate Snapshot with an
"as of" timestamp and revalidate behind it. The web answer is already up to an hour old because the
server caches the board, so a device copy adds no new class of staleness — it only makes the age
visible, which is the part a snapshot without a timestamp was hiding.

**A verdict is not a snapshot.** `/verify/[code]` ships its shell and never its answer: a cached
"valid" for a revoked certificate is a legal problem, not a UX one, and offline the screen says it
cannot verify now. The same rule covers `/consultation`'s availability, where a stale slot silently
collides, and `/admin`'s moderation reads, which a packaged console never serves.

Nothing here moves a write offline for a screen without an outbox, and nothing here makes a
server-owned answer current by caching it.

The per-read classification of plan, usage, subscription, connected apps, MCP grants, admin
capability, payment, rates and verify is [Member read policy (device
cache)](../security.md#member-read-policy-device-cache) (#2409).
