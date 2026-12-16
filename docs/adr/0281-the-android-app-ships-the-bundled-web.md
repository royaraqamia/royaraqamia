# The Android app ships the bundled web

**Status:** accepted 2026-12-13. Supersedes [ADR-0089](0089-the-android-app-is-native.md) and the
bundled half of [ADR-0088](0088-the-app-bundles-the-surfaces-whose-rows-are-local.md). Work order:
[bundled-app.md](../mobile/bundled-app.md).

The app is a remote-URL shell: the WebView loads `https://royaraqamia.com` (ADR-0036), every route
is handed to that document, and 29 Kotlin ports are compiled with 26 of them gated, all switched off
behind `NATIVE_SURFACES_VISIBLE = false` (#1682). The cost is measured and unchanged by any cache: a cold
launch commits the document 3.6-8.1 s after the process fork (median about 4.5 s), a warm one
1.0-3.0 s, and the launch navigation is never worker-controlled — 12 of 12 launches reported
`serviceWorker.controller === null` and `workerStart === 0`, so no cached document is reachable
([android-shell.md](../mobile/android-shell.md)). Offline, the app opens on a blank themed page
(ADR-0067's 2026-10-30 amendment).

ADR-0089 answered that with native screens and measured its own ceiling: the spike's bundled document
committed in 2.6 s but still mounted its first screen at 4.1 s, because bundling removes the network
and keeps the engine. It then chose to remove the engine, at a stated cost of two implementations
forever. Six and a half weeks later that cost is 294 commits and 79,521 Kotlin lines, 26 of 44
surfaces carrying a passing port, and none of them shipped. The owner's decision on 2026-12-13 is that the parity cost, not the engine,
is the thing worth removing.

## The decision

- **The APK ships the member screens' documents.** The same `frontend/ui/**` compiles a second time
  into an app target served from `https://localhost`; `server.url` is unset.
- **The site stays the server-rendered surface.** RSC, Server Actions, Supabase cookies and
  `proxy.ts` are untouched. The app target has no RSC and no Server Actions, and its data reads are
  the device tier `perf/surfaces.json` already declares (ADR-0268).
- **The ports are not the app.** `NATIVE_SURFACES_VISIBLE` stays `false`; the Kotlin screens stay
  compiled, gated and unshipped. Deleting them is a later decision, not this one.
- **The split is by the kind of answer.** 48 route patterns are bundled; 32 stay remote by rule:
  `/admin` and its 20 subpages, `/mcp/connect`, the four legal pages, the two `/coding` routes, the
  four retired lead forms, and `/account/submissions`, whose row is hidden with this change.
- **No second design.** A bundled screen is the site's components, not a copy, so nothing is matched
  pixel by pixel. ADR-0118's gate keeps its meaning for a port and does not gate the app.
- **Live truth is never cached as truth.** `/verify/[code]` ships its shell and never its verdict;
  consultation slots and admin reads stay live (ADR-0031's 2026-12-13 amendment). `/rates` paints the
  last snapshot with a timestamp, which ADR-0031 already allows.
- **The bundle updates without a native rebuild** (ADR-0282), because otherwise every copy change
  ships through an APK release.

## Considered options

- **Keep the remote-URL shell.** Rejected: a document the app never downloaded cannot be rendered,
  so the offline launch floor is architectural, and #499's pre-warm measured inside the noise.
- **Finish the native app (ADR-0089).** Rejected by the owner: two implementations of every screen,
  in two languages, forever, with a measured gate per screen; the cost is the parity, and it has not
  shipped a single port yet.
- **Bundle everything, including admin and consent.** Rejected: a distributed binary makes the
  operator console readable, and a packaged consent screen is a second consent route (ADR-0178).
- **A Trusted Web Activity.** Rejected: it is the PWA in a Chrome tab, so it gives the launch and
  loses FCM push, the recitation service and the update channel.
- **React Native or Compose Multiplatform.** Rejected: neither is this tree's UI, and the argument
  for native was already declined.

## Consequences

- **Two build targets, one tree.** A component that only works with server props fails the app
  build's graph gate; that gate is what keeps the second target honest.
- **The APK is the content cadence for bundled screens.** ADR-0282 is the mitigation it makes
  load-bearing.
- **The WebView floor stays.** 2.6 s to commit and 4.1 s to first mounted is the shape's measured
  ceiling, not a regression to fix later.
- **The visual gate describes ports, not the app.** Its evidence stays committed; no new port is
  switched on.
- **`docs/mobile/parity-plan.json` and `screens.json` remain the record** of the ports and the gate
  that measured them. This ADR does not delete them.

## What this does not decide

- **iOS.** No shared UI beyond the same React tree.
- **The ports' deletion.** A separate decision after the cutover.
- **The auth token's exact shape.** Implemented in the plan's phase 7, contracted in
  `shared/contracts` as everything else is.

## Amendment (2026-12-16, #2512)

Phase 7 (#2509) left the four non-login auth routes — `/auth/signup`, `/auth/verify-otp`,
`/auth/reset-password` and `/auth/update-password` — remote until the shell mints their email/OTP
grants, and the bundle carries documents only for `/auth/login` and `/auth/error`. The manifest now
says the same: those four patterns moved from `bundled` to `remote`, leaving 44 bundled patterns
and 18 remote manifest patterns. A route the bundle does not draw is remote, never a bundled
pattern whose document is missing; `check:native-manifest` refuses the latter.
