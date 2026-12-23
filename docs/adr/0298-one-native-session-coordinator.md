# One native session coordinator

The bundled Android app asks the shell and the WebView for the same session at the same time on a cold
start. Before this decision the shell's launch restore, its resume restore and the document's
`SessionProvider` each called `NativeAuth.restore()` independently. `NativeAuthProvider` built one
`Session` and `AppGraph` built another, all sharing one Keystore token store and one WebView cookie jar.

The race surfaced as "first open offline, second open online": one caller adopted the persisted
session, the next entered `Session.renew()` while the page was foreground, and `DocumentForeground`
told the native side not to rotate. `NativeAuth.restore()` reported `Unreachable` even with a valid
snapshot, and the page painted its cached read-only state across the app until it was reopened. That
flag was written for the remote-URL shell, where the live origin page owns rotation through
`@supabase/ssr`; under the bundled `https://localhost` document there is no page-side cookie client,
so native is the only refresher and the flag was blocking the only writer.

## Decision

`Session` is the one process-scoped coordinator. `NativeAuthProvider` creates it once and every
caller — the shell launcher, `ShellAuthBridge`, `AppGraph` and its worker — resolves that same
instance. The coordinator holds one lock across adoption, expiry check and refresh, so concurrent
callers wait and reuse the refreshed snapshot instead of starting a second refresh against a
single-use token. `start()`/`restore()` only return true for a fresh token: an expired cookie is
adopted for its identity and refresh token and then renewed under the same lock. `renew()` keeps the
generation check for request 401s.

The native sealed store is the authority for the bundled document. The site cookie jar is a
projection written after every native rotation for live-origin crossings, and is read back when the
live page may have rotated it. `DocumentForeground` now records only whether a live-origin page is
in front; `MainActivity` updates it from activity resume state and whether the committed document is
bundled or remote. A bundled document never owns the refresh chain.

`ShellAuthBridge` pushes fresh session changes to the page through `window.__royaAuthStateChanged`.
The page subscribes before its boot check and treats only a successful native result as a live
session; an unreachable expired snapshot stays cached/read-only and retries on reconnect, foreground
return or a pushed session.

## Diagnostics

Restore, refresh, sign-in, sign-out and adoption outcomes are recorded in a bounded 16-entry persisted
ring (`SessionDiagnostics`) with the operation, caller, result, source, network/offline and power-save
flags, duration and a safe detail string. No token, email, user id or page enters the ring. The
diagnostics screen and its shared text carry it, so a failing cold start can be read on the phone
without a cable or adb; the network beacon keeps its aggregate-only contract.

## What this costs

Every session operation now pays a lock and a diagnostics write on the IO path. The diagnostics ring
is in ordinary preferences because it contains no secret; losing it costs one device report, never a
sign-in. The live-origin rotation ownership rule remains, because the live site's cookie client is
still the writer while that page is in front.
