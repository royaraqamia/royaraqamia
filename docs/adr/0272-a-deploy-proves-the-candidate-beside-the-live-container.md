# 0272 A deploy proves the candidate beside the live container

Date: 2026-12-12

## Context

`deploy.sh` was `docker compose pull` followed by `docker compose up -d`: the
first process to run a published image was the container serving traffic, and
the only gate came after the healthy one had been replaced. The 2026-12-12
incident is the measurement — a module missing from the runtime stage crash-looped
the origin, and the deploy job learned it from a 150 s timeout (#2415, #2426).

The publish job now proves the artifact starts before it pushes
([ADR-0271](0271-an-image-proves-it-boots-before-it-can-be-published.md)), but
that proof runs somewhere else, with the publish environment. A box-specific
failure — the `.env` the deployment actually carries, a file the image expects at
a path the box mounts differently — still lands on the live container.

The deployment also served a moving tag. `compose.yaml` said `:latest`, so what
was on the box was whatever that tag held at the last pull, and the documented
rollback was a hand edit of the file to an older tag.

## Decision

- **The new image boots beside the live one first.** After pulling, `deploy.sh`
  resolves the digest and starts it as `royaraqamia-candidate` with the live
  `.env`, the image's own defaults and a 2 GB ceiling, then requires the same
  read the healthcheck uses (`/manifest.json`) from inside that container. The
  live container is not touched until it answers, so a bad artifact is a red job
  and an untouched origin.
- **A candidate that has stopped is a failure now.** The wait ends as soon as
  the container is not running, instead of spending its full budget on a process
  that already exited.
- **The stack serves a digest.** `compose.yaml` names
  `ghcr.io/royaraqamia/royaraqamia@sha256:…`, written by `deploy.sh` from the
  digest it proved. `:latest` stays the publish job's staging tag and the
  template a fresh box starts from; it is not what the box runs.
- **The rollback is the previous digest.** Before pinning, the script writes the
  digest the box was serving into `compose.yaml.previous`. A swap that answers as
  the candidate but does not come up restores that file and recreates the stack
  itself; a person can do the same with one `cp`. The previous digest is read
  from the running container's image, so it is the artifact that was healthy even
  when the previous deploy still used the tag.
- **The worker is not started beside the live one.** It claims turns from the
  shared queue, so a second process would take real work. Its artifact is proven
  in the publish job (ADR-0271); what remains in production is the app's boot,
  which is what took the origin down.

## Alternatives rejected

- **`docker compose up -d` and wait.** It is the outage: the live container is
  replaced before anything is known.
- **`docker compose up -d --wait`.** Compose can wait for health, but it waits on
  the new container, not beside the old one; a failing image is still a stopped
  origin.
- **A temporary published port.** The issue's sketch, and it would put a second
  listener on the host. `docker exec` reaches the app the way the healthcheck
  already does, with nothing published.
- **Blue-green behind Caddy.** Two full stacks and a Caddy reload per deploy is
  more moving parts than one extra container, for the same guarantee.
- **Prove a candidate worker too.** A second worker claims live turns. The
  publish smoke is the artifact proof it needs.
