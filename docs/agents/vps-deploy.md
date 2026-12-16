# The self-managed VPS origin

The site has been served from this box since **2026-11-27**: a 2 vCPU / 8 GB / 30 GB Ubuntu 24.04
VPS from Illevante, upgraded from 2 GB on **2026-12-10**. It is the only recurring bill, against a
**$10 a month** cap ([docs/agents/cost.md](cost.md)); the plan was bought at $6.70. Cloudflare is in
front; the app runs in Docker behind Caddy; the image is built in GitHub Actions and published to
GHCR. Render is retired as the origin and kept as the rollback (ADR-0221).

Every command below has been run on this machine. Several differ from the first version of this page
because the box disagreed with it: the network drops port 22, `.env` shipped a `localhost` origin,
and the app port is never published on the host.

## What the box is

- `sshd` listens on **2222 via `ssh.socket`** (not on 22), key-only: `PermitRootLogin no`,
  `PasswordAuthentication no`.
- The login is **`deploy`**, a sudo user. Root exists only through the Illevante console.
- `/opt/royaraqamia/` holds `compose.yaml`, `Caddyfile`, `deploy.sh`, `backup.sh`, `monitor.sh`, `.env`,
  `backup.env` and `monitor.env`; the three env files are `600` and root-owned, so operating them needs
  `sudo`.
- Caddy serves TLS for `royaraqamia.com` and `www.royaraqamia.com`; Cloudflare proxies both with
  SSL mode **Full (strict)**.
- The origin answers Cloudflare and nothing else (ADR-0231): 443 is open to Cloudflare's published
  ranges in `ufw`, Caddy aborts a peer outside them, and the TLS handshake requires Cloudflare's
  Authenticated Origin Pulls certificate. A direct request no longer reaches the app, so
  `cf-connecting-ip` is trusted because the peer is authenticated, not because it was sent.
- `cron` copies the configuration to a dedicated R2 bucket at 03:00 UTC; the Illevante panel sells
  snapshots, but only by hand. A second cron entry runs `monitor.sh` hourly — the box's own health line
  and its only image-cache eviction (see _The box reports its own health_).
- The app port is `expose`d to the Compose network and never published, so health checks run inside
  the container, not with a host `curl`.
- `Publish origin image` holds its own ed25519 key, constrained to `ci.sh` by a forced command and a
  sudoers rule; the key's two verbs are `deploy` and `metrics` (`Origin metrics`), and the owner's key is
  separate and still opens a shell (see _The deploy key_).
- Caddy writes an access log — every request that reaches the origin, its duration and its status — to
  stdout, which Docker keeps as 10 MB × 3 (`json-file`). `metrics.sh` reads that window and now includes
  the host's used memory; the hourly workflow writes the line into `public.origin_samples` with the
  service role, so the read has a 90-day history instead of a rolling window (#2036, ADR-0226).
- The app's own stdout is the same shape (`compose.yaml` pins all three containers to `json-file`, 10 MB × 3
  each) and is therefore not a sink either. The one signal that quits the box is the perf beacon:
  `/api/app-perf` keeps one report in ten of every kind and writes it into `public.perf_samples`, kept 60
  days by a nightly `perf-samples-sweep` (`docs/performance.md`, ADR-0228). Read it with
  `npm run perf:field`; nothing here needs a log shipper.
- Database cost is the third half: a nightly `db-query-samples-snapshot` copies every
  query shape's counters out of `pg_stat_statements` into `public.db_query_counters`
  (text in `db_query_shapes`, the clock in `db_query_snapshot_days`), also kept 90 days.
  `npm run perf:cost` prints the window and the origin samples on one surface (ADR-0235,
  ADR-0245).

## Getting in, and out of trouble

```bash
ssh -p 2222 deploy@91.98.55.148
sudo -i            # when a root shell is genuinely needed
```

Port 22 is not merely closed, it is unreachable from the owner's network — the house connection
drops outbound SSH on 22 while allowing 2222. That is why the listener moved, and why it lives on
`ssh.socket`:

```bash
cat /etc/systemd/system/ssh.socket.d/10-alt-port.conf   # [Socket] ListenStream= / ListenStream=2222
ss -lntp | grep 2222
```

Touching `Port` in `/etc/ssh/sshd_config` corrects nothing while socket activation owns the listener;
`sshd -T` will happily report a port that nothing listens on.

If SSH is lost, the Illevante console is the way back: delete
`/etc/ssh/sshd_config.d/20-hardening.conf` (or the socket drop-in), `systemctl restart ssh`, and fix
the cause with a second session open.

## The ingress: Cloudflare reaches the app, and nobody else

Every per-visitor ceiling is keyed on the address Cloudflare forwards
(`backend/transport/http.ts`). Before 2026-11-28 that header was the only thing saying the request
came from Cloudflare: the box answered a direct connection with the full app, so a client could send
its own `cf-ray` and `cf-connecting-ip` and choose which bucket it spent. Ten `POST /mcp/register`
requests with one forged value exhausted `mcp-register:<ip>`; the eleventh, with a different value,
started empty (issue #1986). The address is believed now because the peer is authenticated
(ADR-0231), in three layers:

| Layer    | File                | What it does                                                                                                                   |
| -------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Firewall | `cloudflare-ufw.sh` | records 443 open to those ranges in the host firewall; it does not gate this port, because Docker publishes past `ufw` (below) |
| Caddy    | `cloudflare.caddy`  | aborts a request whose peer is outside the same ranges, before the app sees it                                                 |
| TLS      | `Caddyfile`         | requires and verifies Cloudflare's Authenticated Origin Pulls client certificate against `cloudflare-origin-pull-ca.pem`       |

The list is generated, not copied. `cloudflare-ips.txt` is the committed snapshot of Cloudflare's
`ips-v4` and `ips-v6` endpoints, and both the Caddy matcher and the firewall script are rendered from
it:

```bash
npm run ingress:refresh              # fetch the ranges and rewrite all three files
npm run ingress:refresh -- --check   # offline: re-render the committed snapshot and compare
```

`ufw` does not see a published container port: Docker NATs 443 through its own iptables path before
the INPUT chain, so the range rules govern a host-bound listener and `ufw status` is not the proof
for this one. Measured 2026-11-28: a peer outside the ranges (`188.133.64.127`) completed a TCP
handshake and was refused by the TLS layer. The refusal that protects the app is Caddy's — the range
`abort` for a forwarded request, and the client-certificate requirement for the handshake itself. A
packet-level rule for this port would belong in `DOCKER-USER`, with its own persistence across
reboots; that is a decision of its own, not something a `ufw allow` line does (ADR-0231).

`scripts/__tests__/ingress.test.mjs` runs that comparison in CI, parses the CA certificate, and checks
the compose mounts and the steps below — a commit that drops a range or the `abort` line fails the
pull request rather than quietly reopening the origin.

**Port 80 stays open, and TLS-ALPN is off.** Renewal is HTTP-01. With the proxy on, the challenge is
forwarded to the origin over 443 and must still be answered, which is why `/.well-known/acme-challenge/*`
is exempt from the abort rule. With the proxy off (the pre-cutover check) the challenge arrives
directly on port 80, which is why 80 stays open to everyone. A TLS-ALPN challenge arrives on 443
without a client certificate and is refused, so the Caddyfile disables it — do not re-enable it, and
do not close 80 without moving to DNS-01 first.

### Turning Authenticated Origin Pulls on

The origin refuses a handshake without the certificate, so the zone has to present it first. The
order is the procedure:

1. Copy the new files to the box, and install the three that change nothing until Caddy reloads:

   ```bash
   scp -P 2222 deploy/vps/cloudflare.caddy deploy/vps/cloudflare-origin-pull-ca.pem \
     deploy/vps/cloudflare-ufw.sh deploy/vps/Caddyfile deploy/vps/compose.yaml \
     deploy@91.98.55.148:/tmp/
   ssh -p 2222 deploy@91.98.55.148
   sudo install -o root -g root -m 644 /tmp/cloudflare.caddy /opt/royaraqamia/
   sudo install -o root -g root -m 644 /tmp/cloudflare-origin-pull-ca.pem /opt/royaraqamia/
   sudo install -o root -g root -m 755 /tmp/cloudflare-ufw.sh /opt/royaraqamia/
   ```

2. Cloudflare dashboard -> the zone -> **SSL/TLS -> Origin Server -> Authenticated Origin Pulls**,
   and switch **Global** on. Cloudflare now presents its client certificate; the running Caddy ignores
   it, so nothing changes for visitors yet.
3. Install the Caddyfile and compose.yaml that mount and verify both files, pull the image whose
   client-auth support is being relied on, then recreate Caddy:

   ```bash
   sudo install -o root -g root -m 644 /tmp/Caddyfile /tmp/compose.yaml /opt/royaraqamia/
   cd /opt/royaraqamia
   sudo docker compose pull caddy
   sudo docker compose up -d --force-recreate caddy
   sudo docker compose logs --tail 20 caddy   # a CA path typo fails here, before traffic does
   ```

4. Apply the firewall rule as root:

   ```bash
   sudo bash /opt/royaraqamia/cloudflare-ufw.sh
   ```

5. Verify both directions (below) and the firewall's view. Only then consider zone-level AOP (an
   uploaded certificate) — the stricter option, because it proves the request belongs to this account,
   not merely to Cloudflare.

**Rollback** is one line: change `require_and_verify` to `verify_if_given` in the site's `tls` block
and recreate Caddy. It accepts either peer while you investigate, and the firewall still limits 443 to
Cloudflare's ranges.

### Proving it

```bash
# From a host that is not Cloudflare (the owner's network, not the box): refused,
# so curl exits 56 instead of printing a body.
curl -sS --max-time 5 --resolve royaraqamia.com:443:91.98.55.148 https://royaraqamia.com/api/version
# openssl shows the handshake ending in an alert instead of an HTTP response:
openssl s_client -connect 91.98.55.148:443 -servername royaraqamia.com </dev/null

# Through the edge: the app is unbroken.
curl -sI https://royaraqamia.com/auth/login | head -1      # 200
curl -s https://royaraqamia.com/api/version                # {"commit":"...","env":"production"}

# What the host firewall admits. It gates the host's own listeners, not this
# published port: Docker's iptables path bypasses ufw (see above).
sudo ufw status verbose | grep 443
```

The limiter probe cannot be repeated in any of its forms: ten requests carrying one forged
`cf-connecting-ip` and one carrying another are refused at the socket, so neither reaches
`/mcp/register` and no bucket is spent.

## Deploy the current image

Publishing is manual and always from `main`, and one dispatch is the whole deploy:

```powershell
gh workflow run 'Publish origin image' -f reason='what this serves'
gh run watch
```

It is a chain of three jobs (ADR-0209 amendment, ADR-0221 fourth amendment):

1. `publish` builds the image, starts the artifact in the runner — the app answers `/manifest.json`
   and `/api/version`, the turn worker reaches its runner — and only then pushes
   `ghcr.io/royaraqamia/royaraqamia:latest` and `:<sha>`
   ([ADR-0271](../adr/0271-an-image-proves-it-boots-before-it-can-be-published.md)).
2. `deploy` connects with the workflow's own key, whose `authorized_keys` entry forces
   `sudo -n /usr/bin/bash /opt/royaraqamia/deploy.sh` — the only command sudoers allows it — and fails
   unless `https://royaraqamia.com/api/version?deploy=<sha>` answers with that commit. The script
   pulls the tag, boots the new image in a candidate container beside the live one, and only swaps
   once it answers `/manifest.json`; the stack then serves that digest, and a swap that still fails
   is put back to the previous digest
   ([ADR-0272](../adr/0272-a-deploy-proves-the-candidate-beside-the-live-container.md)).
3. `purge` calls `purge-cache.yml` to re-read the discovery documents and purge the zone.

`-f deploy=false` stops after the push. A failed run is re-runnable from the Actions page.

The manual path stays for the box's own operations — a pinned rollback, a `.env` change, a drill:

```bash
ssh -p 2222 deploy@91.98.55.148
cd /opt/royaraqamia
sudo bash deploy.sh
sudo docker compose exec -T app node -e \
  "fetch('http://127.0.0.1:3000/api/version').then(r=>r.json()).then(j=>console.log(j.commit))"
```

Compare that commit with `git rev-parse --short HEAD`. `deploy.sh` pulls `:latest`, boots it as
`royaraqamia-candidate` with the live `.env`, and only recreates the stack once the candidate
answers `/manifest.json`; it pins the digest in `compose.yaml` and keeps the digest that was serving
in `compose.yaml.previous`. It does not touch `docker inspect`-visible build metadata: the build SHA
lives in `/api/version` and `public/sw-version.js`, because the Dockerfile sets it in the build stage
only. A change to `deploy.sh` is installed by hand —
`sudo install -m 755 deploy/vps/deploy.sh /opt/royaraqamia/deploy.sh` — because the workflow runs
the box's copy, it does not update it.

Disk is the recurring risk: each pull keeps the previous image. Keep the box near a third full.

```bash
sudo docker image prune -af
df -h /
```

## The deploy key

`Publish origin image` and `Origin metrics` authenticate with their own ed25519 key, never the owner's.
It has three halves, and all three are what make the key harmless to hold in Actions:

- `ORIGIN_SSH_KEY` (Actions secret) — the private half.
- `deploy`'s `~/.ssh/authorized_keys` — one line, with a forced command and no PTY:

  ```
  command="sudo -n /usr/bin/bash /opt/royaraqamia/ci.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding ssh-ed25519 AAAA... gh-actions@royaraqamia
  ```

- `/etc/sudoers.d/royaraqamia-deploy` — the one command it may run as root:

  ```
  deploy ALL=(root) NOPASSWD: /usr/bin/bash /opt/royaraqamia/ci.sh
  ```

`ci.sh` accepts exactly two verbs and nothing else: no argument means `deploy`, and `metrics <window>`
prints the origin's numbers. The verb is read from `SSH_ORIGINAL_COMMAND`, matched literally, and never
passed to a shell — so a request that is not one of those two words exits 64 (ADR-0226).

`no-pty` plus the forced command is load-bearing: the key cannot open a shell, so the workflow's
verification runs over HTTPS from the runner rather than on the box. `sudo -n true` still fails
afterwards — that is the proof the scope is one command, not sudo. `deploy` stays in the `sudo` group
for interactive work, which is password-gated and irrelevant to a headless run.

**Installing or rotating it**, as root, with both scripts already copied to `/tmp`:

```bash
install -o root -g root -m 755 /tmp/ci.sh /opt/royaraqamia/ci.sh
install -o root -g root -m 755 /tmp/metrics.sh /opt/royaraqamia/metrics.sh
printf 'deploy ALL=(root) NOPASSWD: /usr/bin/bash /opt/royaraqamia/ci.sh\n' >/etc/sudoers.d/royaraqamia-deploy
chmod 440 /etc/sudoers.d/royaraqamia-deploy
visudo -c
# then point the key's authorized_keys line at ci.sh, as `deploy`:
sed -i 's|/opt/royaraqamia/deploy.sh|/opt/royaraqamia/ci.sh|' ~deploy/.ssh/authorized_keys
```

Prove both verbs before trusting them:

```bash
ssh -p 2222 deploy@91.98.55.148              # runs deploy.sh
ssh -p 2222 deploy@91.98.55.148 "metrics 1h" # prints requests=, rps=, p95_ms=
```

An access log is what `metrics` reads, so the Caddyfile needs `log` in the site block; without it the
verb prints `requests=0` and says so on stderr.

`ORIGIN_KNOWN_HOSTS` pins the box's host keys as `[91.98.55.148]:2222`; `VPS_HOST`, `VPS_PORT` and
`VPS_USER` are Actions variables. `ssh-keyscan` does not work from the owner's network (the client's
first key exchange is unsupported against this server), so read the keys from the box instead and
check the fingerprint:

```bash
cat /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_rsa_key.pub   # ed25519 is SHA256:FDmP5Bo+7vzF6ty93jJR4RPHaSjg3tWh/nLAdaaF0b0
```

**Rotating.** Generate a new pair, append its constrained line to `authorized_keys`, set
`ORIGIN_SSH_KEY` to the new private key, prove one dispatch, then delete the old line. A line whose
`command=` option loses its quotes is rejected by `sshd` exactly like a wrong key, so check the file
after editing it (`tail -1 ~/.ssh/authorized_keys`).

**Nothing about this changes the rollback.** It is still the previous digest, run by hand — a
dispatch tags `:latest` with the commit it just built and would serve it over the pinned older image.

## The box reports its own health

Nothing measured the box before this (#1885): a full disk surfaced as a failed deploy, and a restart
loop surfaced as a customer's `500`. `monitor.sh` runs hourly from root's crontab and sends one
Telegram message per problem to the bot the repository already uses. Silence means healthy, apart from
one line a day at `HEARTBEAT_HOUR` — a cron that died is otherwise as quiet as a box that is fine.

It checks disk, memory, all three containers running, the app's own Compose healthcheck and recent restarts,
then evicts the image cache **by a gauge, never by an image's age**: a build date says nothing about
whether the box still needs the image. Over `DISK_SOFT_PCT` (70) the dangling layers go, over
`DISK_HARD_PCT` (85) every unused image goes. The rollback is a GHCR tag, so an evicted image costs a
re-pull, never the rollback itself. A problem that persists is re-sent every `REPEAT_HOURS` (6), not on
every run; a recovered box forgets the reminder so the next problem speaks at once.

```bash
crontab -l                      # 17 * * * * /opt/royaraqamia/monitor.sh
grep royaraqamia-monitor /var/log/syslog   # a send that failed, and anything it would have sent
```

Prove it on the box, without waiting for a threshold — this sends for real, which is the point:

```bash
sudo DISK_SOFT_PCT=1 /opt/royaraqamia/monitor.sh
```

It refuses to run as `deploy` and refuses a `monitor.env` it cannot read or that lacks either credential:
as the wrong user it cannot read the `600` env file or the docker socket, and the run would report every
container down into a syslog nobody reads.

Its state lives in `/run/royaraqamia-monitor.state`, not `/var/tmp`: that directory is sticky and
world-writable, and `fs.protected_regular=2` refuses even root a truncating write to a file another user
owns there — which is exactly what one wrong-user run left behind. `/run` is emptied at boot, so a
rebooted box may repeat one alert; that is the right trade against a monitor that cannot remember it
already spoke.

Thresholds and the bot credentials live in `/opt/royaraqamia/monitor.env` (`600`, root-owned, never in
the repository). Editing it is enough; nothing restarts.

**Installing it on a live box** is one root session (the same block the rebuild uses, with the bot token
from BotFather — the token the repository's own Telegram workflow already uses):

```bash
sudo -i
cd /opt/royaraqamia
cat > monitor.env <<'EOF'
TELEGRAM_BOT_TOKEN=<token>
TELEGRAM_CHAT_ID=<chat id>
EOF
chmod 600 monitor.env
install -o root -g root -m 755 /tmp/monitor.sh /opt/royaraqamia/monitor.sh
(crontab -l 2>/dev/null | grep -v 'royaraqamia/monitor.sh';
 crontab -l 2>/dev/null | grep -q '^PATH=' || echo 'PATH=/usr/local/bin:/usr/bin:/bin';
 echo '17 * * * * /opt/royaraqamia/monitor.sh') | crontab -
crontab -l
/opt/royaraqamia/monitor.sh; echo "ran: $?"
```

## Runtime configuration

`.env` is root-owned and `600`, so it is edited with `sudo`, never copied into the repository.

**The one key that breaks everything quietly** is `NEXT_PUBLIC_SITE_URL`. It must name the same
origin as `PUBLIC_ORIGIN` — `https://royaraqamia.com`, never `http://localhost:3000`. The app treats
a disagreement as fatal (ADR-0178): every route that builds an absolute URL throws, while pages that
were prerendered at build time keep rendering, so the first symptom is a `500` from a single
endpoint such as Google sign-in.

After editing, recreate the app — a config change is not picked up by a running container:

```bash
sudo docker compose up -d --force-recreate app
sudo docker compose exec -T app printenv PUBLIC_ORIGIN NEXT_PUBLIC_SITE_URL
```

## Backups

The box has nothing to lose except `.env`: the image is public and every other file is in git. The
recovery contract is `/opt/royaraqamia` copied nightly to an R2 bucket of its own
(`royaraqamia-vps`), with a credential scoped to that bucket so a compromised VPS cannot read the
database dumps (`docs/supabase.md`).

`backup.sh` archives `compose.yaml`, `Caddyfile`, `cloudflare.caddy`,
`cloudflare-origin-pull-ca.pem`, `deploy.sh` and `.env`, uploads it under `vps/`,
and re-lists the object so a backup that was never stored fails loudly. `backup.env` carries the
credentials and is not inside the archive.

Schedule and retention, as configured:

```bash
crontab -l        # PATH=/usr/local/bin:/usr/bin:/bin, then 0 3 * * * /opt/royaraqamia/backup.sh
cat /etc/logrotate.d/royaraqamia-backup
```

The `PATH` line is load-bearing: cron's own is `/usr/bin:/bin` and the AWS CLI v2 installs into
`/usr/local/bin`, so without it the job fails nightly with `aws: command not found`. Prove the cron
environment any time with:

```bash
env -i PATH=/usr/local/bin:/usr/bin:/bin /opt/royaraqamia/backup.sh
```

An R2 lifecycle rule on the `vps/` prefix expires objects after 30 days. The panel's snapshots are
manual: take one before anything risky (`pre-cutover-<date>`), and know that the tar is the layer
that has actually been restored.

**The drill**, run once already and worth repeating after any change to the file set. It proves the
restored file is the one the app boots from, not merely that an archive exists:

```bash
cd /opt/royaraqamia
sudo -i
set -a; . ./backup.env; set +a
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto
aws s3 cp s3://royaraqamia-vps/vps/<newest>.tar.gz /tmp/ --endpoint-url "$R2_ENDPOINT"
sha256sum .env > /tmp/env.sha
mv .env .env.before-drill
tar -xzf /tmp/<newest>.tar.gz -C /opt/royaraqamia
sha256sum -c /tmp/env.sha
docker compose up -d --force-recreate app
docker inspect -f '{{.State.StartedAt}}' royaraqamia
docker compose exec -T app node -e \
  "fetch('http://127.0.0.1:3000/manifest.json').then(r => process.exit(r.ok ? 0 : 1))" && echo restored
rm -f .env.before-drill /tmp/<newest>.tar.gz /tmp/env.sha
```

`R2_*` names are not what the CLI reads, hence the `export`; `--force-recreate` is what makes the
new `.env` the one the container reads; `StartedAt` is the evidence it happened.

## Certificates, and testing a new origin before cutover

Caddy obtains Let's Encrypt certificates itself. The order matters, and it is the order that was
used here: a name must resolve **directly** at the box (Cloudflare proxy off) before Caddy can get a
certificate for it, and only then does the proxy go back on. Doing it the other way gives
`Full (strict)` an origin it cannot verify. The ingress rule does not block this: validation is
HTTP-01 on port 80, which stays open for exactly that reason, while 443 admits only Cloudflare (see
_The ingress: Cloudflare reaches the app, and nobody else_).

In the zone: the apex is now an **A record to `91.98.55.148`**; it used to be a CNAME to
`royaraqamia.onrender.com`, and a CNAME and an A record cannot share the apex, so a future move is a
delete-then-add, not an edit. Two proxied `*.royaraqamia.com` wildcards belong to other hosts;
explicit records always win over them.

A temporary hostname (`vps.royaraqamia.com`) was used for the pre-cutover checks and then removed,
together with its Caddy block. If it is ever repeated, know that **Google sign-in on a temporary
hostname lands on production**: the OAuth callback is built from `PUBLIC_ORIGIN`. Testing the
authenticated pages there needs two temporary changes, both reverted afterwards — `PUBLIC_ORIGIN`
and `NEXT_PUBLIC_SITE_URL` set to the test origin in `.env`, and the test origin added to Supabase →
Authentication → URL Configuration → Redirect URLs.

## Rollback to the previous image

The rollback is the previous digest, not a second host. `deploy.sh` writes the digest the box was
serving into `compose.yaml.previous` on every deploy, so putting it back is one `cp`:

```bash
cd /opt/royaraqamia
sudo cp compose.yaml.previous compose.yaml
sudo docker compose up -d --remove-orphans
```

`deploy.sh` does the same restore itself when the candidate answers but the swapped stack does not
come up. Then dispatch `Purge the edge` (or purge from the Cloudflare dashboard), and note the commit
in the incident. Do not roll back by dispatching `Publish origin image`: it tags the image it builds
`:latest` and its deploy job would serve that commit instead of the one you pinned. The Render
service and `render.yaml` were deleted on 2026-11-27; there is no DNS rollback any more, which is why
the digest is the one that has to be right.

## Rebuilding the box

If the machine is lost, nothing here needs to be invented: provision the same 2 vCPU / 8 GB / 30 GB
Ubuntu 24.04 image, then

1. install Docker (`curl -fsSL https://get.docker.com | sh`) and enable it;
2. copy `deploy/vps/*` over and restore `.env` from the newest archive in `royaraqamia-vps/vps/` —
   `backup.env` and `monitor.env` are deliberately kept out of the archive and are re-created from the
   R2 and bot credentials;
3. move `sshd` to 2222 through `ssh.socket`, create `deploy` with your key, then disable root and
   password login;
4. `ufw allow 22/tcp 80/tcp 2222/tcp` (22 is harmless and useful on another network), then
   `sudo bash cloudflare-ufw.sh` for the host firewall's 443 rule — the edge's ranges, never the
   world; Caddy refuses the peer either way, because Docker publishes past `ufw` (ADR-0231);
5. `sudo bash deploy.sh`, then point DNS at the new IP and purge;
6. install the hourly health cron from _The box reports its own health_, and run it once — a rebuilt box
   that is silent because nobody remembered the cron is the failure this is meant to catch.

## Still open

- `#1885` — the box reports disk, memory, container health and recent restarts hourly
  (_The box reports its own health_), but nothing measures its request rate or latency yet. Until that
  lands, the audit prompts say so instead of inventing a number.
- `#1776` (server-side MP4) and the realtime-voice transport were blocked on this move and can start.
