# The 512 MB budget (historical)

The free Render instance is **0.1 CPU / 512 MB**. The CPU is the budget the edge work protects
(`docs/edge-cache.md`); this page is the other one. A single request that holds a large body has no
neighbour to share with, so the caps below are the difference between a slow answer and an OOM restart
that takes every open stream with it.

The Next server and Sentry are the floor. Everything here is what a request may add **on top** of
that floor; the numbers are ceilings, not reservations.

> **The origin moved to a self-managed VPS on 2026-11-27** ([ADR-0221](adr/0221-the-origin-runs-on-a-self-managed-vps.md)):
> the site is served from an 8 GB box (7.8 GiB, upgraded from 2 GB on 2026-12-10) with no spin-down,
> and the app container is capped at 5 GB (`deploy/vps/compose.yaml`). The 512 MB budget and the
> warning below are kept as the record of why the move happened; Render remains the documented
> rollback. The operator steps are in [docs/agents/vps-deploy.md](agents/vps-deploy.md).
>
> The assistant's durable turn runner is a **second container from the same image**
> ([ADR-0233](adr/0233-a-turn-outlives-its-request.md)), capped at **384 MB** in Compose, and Caddy is
> capped at **192 MB**. The three ceilings add to 5,696 MiB of the 7.8 GiB host, leaving about 2.2 GiB
> for the OS and page cache. The runner's RSS is still measured rather than assumed: it holds one
> turn's context window and a 1.5-second text buffer, not a request's body. The app's 5 GB line is the
> ceiling; the runtime heap stays at 1 GB (`NODE_OPTIONS` in the `Dockerfile`).

## What a request may hold

| Path                               | Ceiling                                                                                              | Where it is enforced                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Avatar upload (multipart)          | 5 MB + 64 KB overhead                                                                                | `readMultipartWithin` in `app/api/me/avatar/route.ts`              |
| Post image upload (multipart)      | 5 MB + 64 KB overhead                                                                                | `readMultipartWithin` in `app/api/community/media/route.ts`        |
| Chat attachment upload             | 25 MB                                                                                                | **client → Supabase Storage**; the bytes never pass through Render |
| Chat inline image (assistant turn) | 5 MB                                                                                                 | `ATTACHMENT_IMAGE_MAX` in `chat-agent-service.ts`                  |
| Chat document (assistant turn)     | 25 MB upload; 5 MB PDF; 1 MB per inflated entry; 2 MB across entries; 2,000 entries; 100k characters | `document-text.ts`                                                 |
| Concurrent document reads          | 1 reading + 2 waiting; the slot is taken before the download                                         | `withDocumentSlot` in `document-text.ts`                           |
| Optimized image (first hit)        | one decode at a time; 12 MP source; 2400 px stored edge                                              | `withImageDecodeSlot`, `IMAGE_MAX_PIXELS`, `imgOptMaxInputPixels`  |
| Exports, boards, feeds             | page-bounded reads; no whole-table materialisation                                                   | the query contracts                                                |

The multipart rows used to be unbounded before the controller's own `file.size` check: `formData()`
buffers the whole body first, so a body the edge let through was already resident. `readMultipartWithin`
counts the stream and refuses at the file limit plus a small overhead, before parsing. The peak while
the `Blob` is assembled is about twice the ceiling, which is why 5 MB is a safe number and 25 MB would
not be.

## The document reader

A chat document is downloaded only for the assistant turn that reads it, extracted to text, and
dropped with the turn (ADR-0140). The caps are about the extractor, not the bucket:

- **1 MB per inflated entry, 2 MB across entries.** A memo's `word/document.xml` is a few kilobytes.
  The check reads the size the archive's own directory declares, before JSZip inflates it, so a zip
  bomb is refused without the allocation it was built to cause. The old 8 MB ceiling was measured to
  add 166 MB of RSS for one document in this process; 1 MB adds roughly a twentieth of that.
- **5 MB for a PDF.** A PDF has no archive entry to budget: its object graph and embedded images are
  bounded by the file itself, so the reader refuses a larger file before PDF.js opens it.
- **2,000 entries**, so a directory with a million names is refused before the reader walks it.
- **1 concurrent read, 2 waiters.** The slot is taken before the file is downloaded (#1989), so the
  bytes resident are the reads in flight, not every turn that arrived. A fourth turn is refused with
  the existing "the attachment could not be read" sentence instead of waiting without a cap, and a
  waiter leaves at the turn's deadline. Queue depth and wait time are written to the log once per
  wait.
- **SAX events, not a DOM tree.** Memos and decks feed `Words` straight from parser events; workbooks
  and ODS build a compact element tree only for the attributes and subtrees they need. No reader
  holds a `fast-xml-parser` tree many times the size of its input.

A refused archive answers the existing "the document could not be read" sentence — no new copy.

## Residual risks

- **PDF.js on a PDF under 5 MB.** The page cap (20) bounds the text, not the file's object graph or
  its embedded images; the 5 MB file budget bounds the file. A larger PDF is an ordinary refusal.
- **`sharp` on a large source image.** Uploads refuse anything above 12 MP and store a copy whose
  longest edge is 2400 px, so a stored cover cannot ask libvips for more than 48 MiB of RGBA
  (#1787). The community cards and avatars draw that copy through `/api/media/optimize`, where
  `withImageDecodeSlot` lets one decode run at a time; other images keep Next's optimizer, bounded by
  the same number through `experimental.imgOptMaxInputPixels`. An object above the cap is refused,
  never passed through (#2357); the recompress job is what bounds the objects stored before the
  boundary moved. The encoded variants themselves live in a bounded 32 MiB map
  (`backend/services/images/image-variant-cache.ts`) keyed by source path, width, quality and
  accepted format, so a repeat view is answered without fetching the source or entering the decode
  slot, and the route grants `s-maxage` so a shared cache may keep the variant. `/api/media/optimize`
  is in the generated public API read rule and sends `Vary: Accept`, which that rule keys on with
  `normalize`, so JPEG, WebP and AVIF are separate edge entries (#2259, #2693).
- **The MCP context cache.** `backend/services/mcp/token-cache.ts` holds one resolved MCP context —
  a user-scoped Supabase client, measured at 16.4 KiB — per access token, for five minutes or until
  the token expires. It is bounded at 500 entries, roughly 8 MiB of the 1 GB heap
  (`TOKEN_CACHE_MAX_ENTRIES`), evicts least recently used entries past the bound and sweeps expired
  ones on every write. Rotation drops its predecessor through `invalidateTokenCache`, so the bound
  covers what that invalidator cannot see: a grant abandoned without a revoke, and an access row the
  nightly sweep deleted before the client refreshed (#2455). `tokenCacheStats()` rides on the
  `[memory]` line.
- **Concurrent paths.** A multipart upload and a document read can overlap; both are capped
  independently. The sum is what the memory graph watches.

## What the process reports about itself

The deleted Render blueprint gave the **runtime** a 384 MB old-generation heap and the **build** its own 6 GB. That
split is the difference between a collection and a kill: a service-wide
`--max-old-space-size=6144` reached `next start`, and V8 — which collects against the limit it is
given — reported a 6,336 MB heap limit on a 512 MB container, so RSS crossed the wall long before
collection ran ([ADR-0199](adr/0199-the-heap-cap-belongs-to-the-build-and-a-restart-leaves-a-line.md)).
At 384 the reported limit is 576 MB: still above the container, but close enough that a full old
generation triggers collection while the instance is alive.

The log stream carries the two readings the dashboard graph would give:

- `[boot]`, once per start: the release, the commit, the instance, the RSS at start, the heap limit
  the process actually has, the previous start and how long that process had been running, and
  whether this start came off the same commit (`false` is a deploy, `true` is the same build coming
  back).
- `[memory]`, every five minutes: RSS, heap used and total, the heap limit, external memory, native
  buffers (`arrayBuffersMb`, a **breakdown** of external memory, not an extra bucket), `remainderMb`
  (RSS minus heap total minus external — the part a heap snapshot cannot show) and uptime. It also
  carries `mcpTokenCache`, the MCP context map's `{ entries, maxEntries }`, because that map's size
  follows connections rather than traffic and the process total cannot separate it from the rest.

A `heapUsedMb` that climbs toward `heapLimitMb` over hours is the leak question answered; one that
sits flat near the limit through an ordinary day is the plan question. The previous-boot fields need
`UPSTASH_REDIS_REST_URL`/`_TOKEN` and are `null` without them — local development and CI.

**Baseline recorded 2026-11-21.** Over the seven days to that date the app's `[memory]` samples put
RSS at p50 296 / p75 341 / p95 411 / max 425 MB, with `heapUsedMb` around 200, the live heap limit
259 and `externalMb` 35. Subtracting `heapUsed` and external from RSS gives roughly 190 MB, but that
overstates the unexplained part: RSS carries the whole V8 heap, not only the bytes in use. `[memory]`
now logs `heapTotalMb` and a computed `remainderMb` (RSS minus heap **total** minus external), which
will give the accurate figure on future boots; `arrayBuffersMb` only breaks down the external figure
and does not explain the remainder. Render's own memory metric over the same window was p50 313 /
p75 357 / p95 400 / max 449 MiB of a 512 MiB limit, and the origin OOM-killed three times. That is
the baseline against which the caps in this file are judged; it is not a second budget.

**The cap in this file is a blueprint intention, not a live fact.** Every boot line observed on the
origin in November 2026 reported `heapLimitMb: 259`, and the service's live environment does not
contain `NODE_OPTIONS` at all — V8 is using the limit it derives from the 512 MB container. Raising
it to the blueprint's 384 (a 576 MiB limit) while RSS already reaches 425 MB would let the heap grow
into the wall; on Free, do not "fix" this by applying the variable. Set it deliberately only after
moving to a larger instance.

## Early warning

The watch that read Render's API every six hours (`scripts/memory-watch.mjs`) was deleted with
the blueprint on 2026-11-27. It is replaced by `deploy/vps/monitor.sh`, which samples the box's memory
hourly from `/proc/meminfo` — using `MemAvailable`, so reclaimable page cache is not mistaken for
pressure — and alerts above `MEM_SOFT_PCT` (85%) (ADR-0225). The app's own `[memory]` line every five
minutes stays where it was, inside the container. `#1885` owns what is still missing — the origin's
request rate and latency, not its memory.
The per-sample judgement still holds: a single 257 MB reading preceded an OOM kill by 39 seconds,
so an average over a window would have missed it.

## When the 8 GB box is not enough

The Render `1c-2g` plan this section used to name is history: the origin is the 8 GB VPS, and its
5 GB app ceiling replaces the old 1.5 GB one. The trigger for a larger box is still evidence, not a
feeling: an OOM restart visible in the container log, or `monitor.sh` reporting memory above
`MEM_SOFT_PCT` (85%) through an ordinary day. The ceilings above leave about 2.2 GiB of the host for
the OS and page cache; if a warning comes back after they land, resize the box rather than lowering
the caps further.

Watch the container in `docker stats`, the `[memory]` lines in the log, and Sentry for the
restart-shaped gaps. The edge verifier (`npm run check:edge`) does not cover this budget; it covers
the cache.
