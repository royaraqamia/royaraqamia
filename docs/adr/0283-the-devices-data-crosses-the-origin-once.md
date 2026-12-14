# The device's data crosses the origin once

**Status:** accepted 2026-12-14; the bundle-side restore landed in phase 10 the same day. Release item [#2514](https://github.com/royaraqamia/royaraqamia/issues/2514), phase 10 of [bundled-app.md](../mobile/bundled-app.md). Related: [ADR-0281](0281-the-android-app-ships-the-bundled-web.md), [ADR-0036](0036-the-android-shell-loads-the-live-site.md).

## Context

The Local Store is `<product>__<identity>` in IndexedDB (`frontend/shared/local-store/identity.ts`), and IndexedDB, Cache Storage and cookies are all origin-scoped. The installed app loads `royaraqamia.com` today (ADR-0036). The bundle loads `https://localhost` (ADR-0281), because a document the app never downloaded cannot be rendered offline.

On the update, most of a member's data is already somewhere else: a signed-in product's store is a mirror, so the first read on the new origin hydrates it from the server. Four things are not:

- an **outbox entry that had not drained** — the write exists only on the device;
- a **guest's rows** — the guest namespace has no server copy, and the claim that would create one runs at sign-in, on whichever origin holds the rows;
- a **composer draft** — an unsent sentence in `drafts`, the one signed-in store with no server copy;
- **media bytes** a queued chat message owns.

A gate that drains and claims before the update is not enough on its own: Play updates install in the background, so the first launch after the switch may be the first chance to run anything. The old origin remains reachable, and the app's WebView can still read it, but the new origin cannot.

## Decision

**Read at the old origin, pull at the new one, once.**

1. **The page reads, and only reads.** `/migrate` at `royaraqamia.com` enumerates the Local Store databases (`indexedDB.databases()`), reads every object store its policy names, and uploads the records. It never writes and never deletes.
2. **Only what the server cannot reconstruct crosses.** For a mirrored product the payload carries the outbox and nothing else; a guest crosses whole; `drafts` crosses for a signed-in member (`frontend/shared/local-store/migration-policy.ts`, one row per product, guarded by a test). A product's binary caches (`media`) never cross: a chat attachment may be 25 MB, and an anonymous five-megabyte endpoint must not become a media host. The page says what it left behind.
3. **Raw records, no second sync engine.** A store is read with `getAll()` and restored with `put()`; the value carries its own key, so no key encoding exists and no product's schema is duplicated. Schema drift is the products' own upgrade code, which runs when the app opens the restored database. A per-product importer would be a second implementation of the store, and the two would drift.
4. **One row per identity, and the identity is recorded, not trusted.** The page uploads the remembered account's data and the guest namespace separately, so a guest's rows arrive without the account that installed the app. A `user:<id>` row is `proven` only when the session cookie on the old origin names the same id; an expired cookie leaves the row unproven rather than losing the payload. A guest row carries no id and is claimed at the first sign-in, which is [#1395](https://github.com/royaraqamia/royaraqamia/issues/1395)'s mechanism.
5. **The server holds it for thirty days, and only until the pull confirms.** RLS is on with no policy and the table grants nothing to `anon` or `authenticated`: the page never reads another device's upload. A daily sweep deletes expired rows and rows the pull confirmed. The old origin's copy is deleted only when the bundle's pull confirms, because until then it is the rollback's safety net — the old app still works at the old origin while the site is unchanged.
6. **Everything that does not need the bundle ships first.** `/migrate`, the upload, the pull and the confirmation are live before the update that switches the origin is published; otherwise the first launch after it has nothing to upload to and the copy has no way back. Only the restore waits for phase 10, because it needs a caller at `https://localhost` and that bundle's auth seam ([ADR-0281](0281-the-android-app-ships-the-bundled-web.md)'s phase 7).
7. **A retry is the same migration.** The id is generated and kept on the device, and the server's insert ignores a duplicate, so a retry keeps the first row and its expiry, and the app pulls the id it would have pulled.
8. **A fresh install does nothing.** With no database at the old origin the page carries nothing, uploads nothing, and the app never opens it.

## Considered options

- **Keep the app at `royaraqamia.com`.** Rejected: a bundled document is served from `https://localhost`; the origin change is what "the app ships its own web" means.
- **A general device-backup channel.** Rejected: it would hold member data the server already has, for no recovery the mirror does not provide, and it would need the same endpoint with a much larger privacy surface. The upload is a migration, not a backup.
- **Per-product importers.** Rejected: five products today, each with its own schema and merge rules; the migration would become a second sync engine and drift from the first.
- **Drain and claim before the update, no migration.** Rejected as the only mechanism: the Play Store can install the update before the app runs again. It remains worth doing in the shell while it is still the live app, which shrinks the population the migration must rescue.
- **Carry media through the same upload.** Rejected: up to 25 MB per attachment, anonymous and stored for thirty days. A queued message's text crosses; its attachment is reported as not moved and is re-sent from the bundle.
- **Encrypt the payload at rest with a device-held key.** Not now: the row lives thirty days, is readable only by the service role, and the pull's identity check is server-side. A key would have to cross the origin boundary the migration exists to cross.

## Consequences

- A new public surface, `/migrate`, and one public write endpoint, both declared in `perf/surfaces.json`, `security/api-surface.json` and the plan.
- A guest's content sits on the server for up to thirty days. It is the price of claiming it after a sign-in that has not happened yet; the sweep and the confirmation are what bound it.
- The migration is a data path with a body ceiling, an IP ceiling and one insert: five megabytes, six attempts an hour, idempotent by id.
- Phase 10 landed the restore before the app opens a database (#2512): the shell carries the
  hand-off between origins, the bundle restores through the products' own schema chains, and the
  old origin deletes its copy only after the confirmation. The bare device pass remains the owner's.
- A binary attachment queued before the update is lost with a visible report. That is a limit of this decision, not an oversight.

## Phase 10 landed (2026-12-14, #2512)

The two origins cannot read each other's `localStorage` or IndexedDB, so the shell owns the
hand-off and the bundle owns the restore:

- **Old-origin check and upload.** On a launch where the WebView's data directory still holds
  IndexedDB for `royaraqamia.com`, the shell opens `royaraqamia.com/migrate?handoff=1` first (fresh
  installs have no such directory and never open the page). The page uploads, records the migration
  ids and their counts through `RoyShellMigration`, and returns to `https://localhost`.
- **Restore before the first screen.** `app-native/document.tsx` asks the shell for pending ids
  before mounting; when there are any it loads `bundle-migrate.js` (a separate esbuild script, so the
  ten products' schema chains never enter a screen's chunk). The script restores through the product
  migration chains with `put` in one transaction per database, which makes an interrupted retry
  overwrite the same keys instead of duplicating a write.
- **Proof and deletion.** Pulling a `user:` copy needs the bundle's Bearer token; an unproven row is
  left at the old origin and retried on a later launch. Only a confirmed row moves to the cleanup
  list, and the shell opens `/migrate?done=<ids>&handoff=1`; that page asks `/confirm`, deletes only
  when `consumed` is true, and records the deletion. Nothing else deletes anything.
- **Diagnostics and repair.** The diagnostics screen carries a migration row (phase, identities,
  records, bytes, completion time and the last refusal). A failed or refused restore renders the app
  and retries on the next launch; a fresh install reports no migration. The launch skeleton and its
  offscreen pre-raster flag are removed with the phase ([#2512](https://github.com/royaraqamia/royaraqamia/issues/2512)).

The box evidence is the unit tests over the restore, runner, bridge and state machine plus the
Playwright page spec; the phone upgrade pass (member rows, an undrained outbox and guest rows arrive
exactly once, server rows read back on the box) is the owner's remaining gate.

## What this does not decide

- **The pull and confirmation's credential.** The session cookie proves a member; a guest is pulled by the migration id alone. The bundle presents its Bearer token to both the pull and the confirmation, while the old page still presents its cookie when it can.
- **Restore order.** Whether a database restores before or after the first pull is the bundle's boot sequence, not this contract.
- **A media channel.** If a queued attachment must survive, it needs its own upload with its own ceiling; this decision does not build one.
