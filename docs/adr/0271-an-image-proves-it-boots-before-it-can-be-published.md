# 0271 An image proves it boots before it can be published

Date: 2026-12-12

## Context

The first time a published origin image ran was on the box, in the container
serving traffic. Build green meant "this tree compiles"; nothing meant "this
artifact starts". On 2026-12-12 that gap shipped: #2415 added
`require('./shared/contracts/csp.cjs')` to `next.config.js`, the runtime stage —
an explicit file list, not the build tree — did not copy the module, the build
pushed a green image, `deploy.sh` replaced the healthy container, and `restart:
unless-stopped` turned `MODULE_NOT_FOUND` into a crash loop. The first signal
was the deploy job's 150 s timeout, after the origin was already down (#2426).

The repo's healthcheck cannot be the gate: it fires on the replacement, so its
failure arrives when the damage is done. `scripts/__tests__/runtime-files.test.mjs`
(#2422) closes the exact instance — it compares the config's `require` and
`readFileSync` paths with the runtime stage's `COPY` lines — but it reads the
config's source, so a read shape it does not parse, or a missing file the config
only touches through a helper, is still invisible.

There are two entrypoints from the same image (ADR-0233). The turn worker runs a
different command against a different mount; the app's boot proves nothing about
it.

## Decision

**The runtime stage loads the config in the image.** Its last step is
`NEXT_PUBLIC_WHATSAPP_PHONE=0 node -e "require('./next.config.js')"`. That is the
same code `next start` runs before it listens, against the exact file set that
ships, so the whole class of missing-file crashes fails the build instead of the
deploy. A test refuses a Dockerfile whose runtime stage no longer runs it.

**The build job starts the artifact before it pushes.** `publish-image.yml`
builds with `load: true` and `push: false`, then:

- starts the image and requires `/manifest.json` (the healthcheck's own read) and
  `/api/version` (the commit the deploy job compares) to answer;
- starts `npm run worker:turn` from the same image and requires the runner's
  first log line, which proves the bundle and the wiring resolve.

Only then is the local image tagged and pushed, so GHCR never holds an artifact
that has not run. The smoke carries no database credential on purpose: what it
proves is that the artifact starts and serves, not that the deployment is
configured. A failed smoke is a red run and nothing is published.

## Alternatives rejected

- **Trust the healthcheck.** It fires after the swap; the 2026-12-12 outage is
  exactly what that costs.
- **Publish, then probe GHCR by pulling the pushed tag.** That still puts an
  unrun artifact in the registry, and the rollback would be an image nobody
  tested. Pushing last is the same work with nothing to undo.
- **Prove the worker with a real claim.** It needs the service-role key and the
  live database in the build job, and turns a build into a probe of production
  state. The started line is the boundary: a broken import or a missing file
  fails here, a broken deployment stays the deploy's business.
- **Run the candidate beside the live container on the box (the other half of
  #2426).** It is the right fix for a boot that depends on the box's env, and it
  needs the box and a manual dispatch to verify; the boot proof is the half that
  belongs in CI, and the two do not replace each other.
