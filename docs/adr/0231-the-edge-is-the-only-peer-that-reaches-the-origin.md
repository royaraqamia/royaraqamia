# The edge is the only peer that reaches the origin

Every per-visitor ceiling in the app is keyed on the address `clientAddress()` resolves
(`backend/transport/http.ts`): the auth door's five throttles, MCP registration and the MCP
marketplace, community engagement, comments, search, the following feed, the news board, and the
anonymous allowance subject `hashAnonymousSubject(ip)`. ADR-0174 and #1666 made that function read
`cf-connecting-ip` only alongside `cf-ray`, so a client-supplied address cannot become a key.

That fix assumed the pair could only come from Cloudflare. Since the cutover to the self-managed box
(ADR-0221) it cannot: `deploy/vps/Caddyfile` reverse-proxies every peer, `docs/agents/vps-deploy.md`
opens `443/tcp` to the internet, and there is no Cloudflare-only ingress and no client-certificate
requirement. A direct `GET https://royaraqamia.com/auth/login` resolved at the box's own A record
answered `200`, `text/html`, with the full application and no `cf-ray`. Ten `POST /mcp/register`
requests with one forged `cf-connecting-ip` exhausted the `mcp-register:<ip>` bucket; an eleventh
carrying a different value started empty. The bucket was the header, and the header was whatever the
client wrote.

## The decision

The boundary is the socket, not the header. Three artifacts, reviewed with the app, make the peer
authenticated before the header is believed:

1. **Source ranges at the ingress.** `deploy/vps/cloudflare.caddy` aborts any request whose peer is
   outside Cloudflare's published ranges, and `deploy/vps/cloudflare-ufw.sh` records the same ranges
   as the host firewall. The firewall is not the gate for this port: Docker publishes 443 through
   its own iptables path, so `ufw`'s INPUT rules never see a published container port (measured
   2026-11-28: a peer outside the ranges completed a TCP handshake and was refused at TLS). It
   governs a host-bound listener and the host's own services; Caddy refuses the container's peer.
   Both are rendered by `npm run ingress:refresh` from `https://www.cloudflare.com/ips-v4` and
   `/ips-v6` into `deploy/vps/cloudflare-ips.txt`, so the list is refreshed as a diff, never
   hand-copied.
2. **Authenticated Origin Pulls.** Caddy requires and verifies Cloudflare's client certificate
   against Cloudflare's published CA (`deploy/vps/cloudflare-origin-pull-ca.pem`), so a spoofed
   source address cannot stand in for the edge: the certificate is a property of the connection.
3. **The ACME path, deliberately.** Port 80 stays reachable because the certificate renews over
   HTTP-01, and with the proxy off that connection comes from the CA's own addresses, not
   Cloudflare's; with the proxy on the challenge is forwarded to the origin over 443, so the challenge
   path is exempt from the abort. TLS-ALPN is disabled in the Caddyfile because a direct challenge
   handshake on 443 presents no client certificate and would be refused by (1) and (2).

`clientAddress()` does not change. That header trust is now derived from an authenticated peer, and
the function's comment points at the ingress rule so the next reader does not have to rediscover why
the header is believed.

## Why not a second secret header

Adding a shared secret header, or hashing several headers into the key, is the mistake that reading
`x-forwarded-for` was: a client that can open the socket controls every header it sends, so the check
is a puzzle rather than a boundary. It also leaves the direct path to the box in place, and with it
the bypass of the edge's WAF, bot management and DDoS protection. Anything short of closing the
socket keeps each ceiling advisory.

## Consequences

- **The rollout order is load-bearing.** Enable Authenticated Origin Pulls on the zone first (Cloudflare
  starts presenting the certificate; Caddy ignores it), then deploy the Caddyfile that requires it. Doing
  it the other way returns an error page to every visitor. The steps and the rollback are in
  `docs/agents/vps-deploy.md`.
- **Range refreshes are pull requests.** `npm run ingress:refresh` rewrites the snapshot and both
  renderings; a range change is reviewed as the diff it is.
- **A removed rule fails a pull request.** `scripts/__tests__/ingress.test.mjs` re-renders both files
  from the committed snapshot and compares them byte for byte, parses the CA certificate, and checks
  the compose mounts and the runbook. Prose alone is not the gate.
- **Docker's published ports bypass `ufw`.** The firewall rule is honest about its scope rather than
  a second layer over Caddy: a packet-level rule for this port would belong in `DOCKER-USER` and
  would need persistence across reboots, which is a decision of its own. What refuses the peer today
  is Caddy — the range abort for a forwarded request, and the client certificate for the handshake.
- **Global AOP is the shared certificate.** It proves the request came from Cloudflare's network, not
  from this account. Zone-level AOP (an uploaded certificate) is the stricter upgrade, and it is a
  later decision because it puts a private key in a dashboard, not in the repository.
- **The pre-cutover block is exempt on purpose.** A temporary direct name (`vps.royaraqamia.com`) is
  the one window that needs a peer outside the edge; the block is commented out the moment the check
  is done.

## Related

- ADR-0174 (Cloudflare in front), ADR-0221 (the self-managed origin), issue #1666 (which header pair),
  issue #1986 (this).
