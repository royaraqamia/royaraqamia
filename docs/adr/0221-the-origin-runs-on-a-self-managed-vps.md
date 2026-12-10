# The origin runs on a self-managed VPS

The Render free instance is OOM-killed every few days: p95 memory 425 MiB
against a 400 MiB budget, a peak of 429 MiB of 512, and a restart that takes
every open chat and MCP stream with it (issue #1767). The caps in
`docs/memory-budget.md` and ADR-0210 are in place and the warnings came back,
so the documented upgrade trigger is met. A return to Vercel is not available:
Hobby was paused twice at 4,374 pageviews on 4h06m of Fluid Active CPU, and
Cloudflare Workers fails both on its 10 ms CPU budget and on the Windows build
of `opennextjs-cloudflare` with Node middleware (ADR-0174).

A 2 vCPU / 2 GB VPS costs $6.70 a month. It is a real Linux machine, so the
native dependencies this app already relies on -- `sharp`, `web-push`, the
`node:dns` egress guard and the specialist roster read from disk -- run
unchanged, and long-lived SSE streams are ordinary connections rather than a
platform limit. Supabase stays managed; only the Next.js origin moves.

> **Amended 2026-11-26 — the box is bought, and it is Illevante.** The plan priced here — 2 vCPU,
> 2 GB, 30 GB, **$6.70 a month** — is the one the owner bought, from Illevante rather than Hetzner:
> the same price for the same shape, from a provider the account was already open with. The
> comparison below stays as the record of how the choice was made, not as the plan in force. The hard
> cap is **$10 a month**, and both the bill and the cap are published in
> [docs/agents/cost.md](../agents/cost.md). The recovery story these consequences left open is settled
> too: a nightly copy of the box's configuration to a dedicated R2 bucket with a rehearsed restore, and
> a provider snapshot as well where the panel sells one.

> **Second amendment, 2026-11-27 — the cutover is done.** Cloudflare's apex CNAME to
> `royaraqamia.onrender.com` became an A record to `91.98.55.148`, `www` likewise, and both names were
> proven over direct TLS before the proxy went back on at Full (strict). Three things the first run of
> the runbook got wrong are corrected there: the origin's `sshd` listens on 2222 because the owner's
> network drops outbound 22 and socket activation ignores `Port` in `sshd_config`; the runtime
> `NEXT_PUBLIC_SITE_URL` must name production or every absolute URL throws (ADR-0178), which is how
> the first Google sign-in on the new origin failed; and the app port is never published on the host,
> so health checks run inside the container. Render stays alive as the rollback until the owner signs
> off, and `render.yaml` is then deleted.

> **Third amendment, 2026-12-10 — the box has 8 GB.** The host was upgraded from 2 GB to 8 GB
> (7.8 GiB), and the app container's ceiling moved from 1,536 MB to **5 GB** in
> `deploy/vps/compose.yaml`, with the turn worker still at 384 MB and Caddy at 192 MB. The 2 GB
> figures above and below stay as the record of the purchase and of how the build was placed; they
> are not the plan in force. The budget and the runbook carry the current numbers
> ([docs/memory-budget.md](../memory-budget.md), [docs/agents/vps-deploy.md](../agents/vps-deploy.md)).

## The decision

1. **Build the image in GitHub Actions, publish to GHCR, run it on the VPS.**
   The 2 GB box cannot hold this build: the Render build machine used a 6 GB
   old-generation heap, and `next.config.js` caps the worker pool at two when
   `RENDER` is set. The workflow dispatches from `main`, passes the public
   `NEXT_PUBLIC_*` values as build args and the service-role key as a BuildKit
   secret, and pushes `:latest` plus the commit SHA. The VPS only pulls and
   runs Compose; no source, no toolchain and no secrets live in the image.
2. **Docker Compose with Caddy, not Coolify.** Two containers are enough: the
   app bound to the internal network and Caddy terminating TLS on 80/443.
   Coolify would add its own Postgres, Redis and dashboard to a 2 GB box that
   is already running Next.js.
3. **Cloudflare stays in front.** Its cache rules and the warm Worker are the
   reason the old 5 GB origin bandwidth cap held; they keep working with a new
   origin IP. The origin serves one hostname behind Caddy, so only DNS and the
   origin IP change.
4. **Render stays live until the new origin is verified.** A temporary
   `vps.royaraqamia.com` name proves sign-in, chat streaming, MCP and the APK
   discovery documents before the main A record moves. Render Free costs $0,
   so it remains an instant rollback for a few days after cutover.
5. **No application code changes.** `Dockerfile`, `.dockerignore`, the publish
   workflow and `deploy/vps/` are deployment artifacts; the app still starts
   with `npm start` and still reads its specialist roster from
   `.opencode/skills/agency`.

## Alternatives

- **Render `1c-2g` at $25.** Zero ops and the existing deploy hook, but 1 vCPU
  and 2 GB for four times the price. Kept as the rollback, not the destination.
- **Build on the VPS with a swap file.** No registry to manage, but a 2 GB
  build of a page set that once needed 6 GB is slow and can take the running
  site down with it.
- **Hostinger KVM 2.** Better $/GB, but a 24-month prepayment with no revenue
  yet. Reconsider when the hosting bill is paid by users.

## Consequences

- Publishing an image is a manual dispatch, matching the current deploy
  workflow: a merge does not ship. Pulling on the VPS is one script.
- Runtime secrets move from the Render dashboard to `/opt/royaraqamia/.env` on
  the VPS; that file is outside the repository and is never baked into an image.
- The VPS is not covered by the database's dumps. Its only unrecoverable artefact is
  `/opt/royaraqamia/.env`: the images are public and every other file on the box is in git, so the
  recovery contract is a nightly tar of the configuration directory to a dedicated R2 bucket plus a
  rehearsed restore, and a provider snapshot where the panel sells one (the steps are in
  `docs/agents/vps-deploy.md`).
- `scripts/memory-watch.mjs` keeps watching Render, which becomes idle after
  cutover; its issue closes when that origin is calm again. The 512 MB budget
  page stays as the record of why the move happened, not as a live constraint.

## Third amendment, 2026-11-27

The rollback is no longer Render. `render.yaml`, `vercel.json` and the Render deploy workflow
were deleted the day the cutover was signed off, and the Render service is deleted in its
dashboard. A bad deploy is answered with the previous image tag in `compose.yaml` and
`deploy.sh`; the steps are in `docs/agents/vps-deploy.md`.

## Fourth amendment, 2026-11-27

Pulling the image stopped being a shell step. A deploy-only key (`ORIGIN_SSH_KEY`) — whose
`authorized_keys` entry forces `sudo -n /usr/bin/bash /opt/royaraqamia/deploy.sh`, with one sudoers
drop-in for that command and no PTY — lets `Publish origin image` pull the image it just built, wait
for the container's `/manifest.json`, and prove `/api/version` names that commit before the edge is
purged. A second credential now exists, and it is scoped to redeploying and nothing else: it cannot
open a shell, read `.env` or run docker directly. The box still only pulls and never builds, and a
rollback is still the previous tag run by hand from the owner's key, because a dispatch re-tags
`:latest` and would fail its own verification against the pinned image.
