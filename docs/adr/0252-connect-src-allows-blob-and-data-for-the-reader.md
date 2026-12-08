# 0252 `connect-src` allows `blob:` and `data:` so the reader can open a file it already holds

Date: 2026-12-08

## Context

The file reader reads bytes with `fetch`: PDF.js range-requests the URL it is
handed, and the code renderer fetches the same URL as text (ADR-0246). Two of
the reader's sources mint that URL in the page instead of naming a host — a
staged attachment (`URL.createObjectURL(file)`) and a generated export (a
`data:` URL from `generated-file-viewer.tsx`).

`connect-src` listed `'self'` and the real hosts, and neither scheme source
matches `'self'` in the browser: `fetch('blob:…')` and `fetch('data:…')` are
both refused. The PDF renderer caught the refusal as
`UnexpectedResponseException` and painted `FILE_VIEWER_COPY.unreadable`, so
every staged PDF, every staged text file and every generated CSV/JSON export
was unreadable, while the same file sent through a chat opened fine — its
signed URL is on `*.supabase.co`, which the allowlist already carries.

## Decision

`connect-src` gains exactly two tokens: `blob:` and `data:`. No host is added,
and no other directive changes.

Both are scheme sources for content the page already holds. A `blob:` URL is
created from a `File` the member just picked, is same-origin by construction,
and stops resolving when its URL is revoked; a `data:` URL is inline page
content. Neither can name another origin, so the allowlist's promise — only our
own origins and the named services — still holds.

## Alternatives rejected

- **Hand PDF.js bytes instead of a URL (`getDocument({ data })`).** It would
  make the viewer hold a whole file in memory and lose the range requests the
  signed-URL path depends on; the renderer would still need a read of the blob
  to get those bytes.
- **A second, non-`fetch` reader per renderer.** PDF.js owns its own transport,
  and a `FileReader` copy would fork the reader for every kind that can arrive
  staged.
- **Upload the staged file before it can be previewed.** The preview exists to
  be the state before sending; posting the bytes to show them would write to
  storage on a tap that may be cancelled.
- **Widen to `connect-src https:`.** ADR-0081 already rejected that: it would
  allow any origin to receive the page's requests, which is not what a local
  blob needs.

## Consequences

A `fetch` of a `blob:` or `data:` URL is now allowed anywhere on the site, not
only inside the viewer. That is the smallest source that unblocks the reader,
and `scripts/__tests__/security-config.test.ts` asserts both tokens so removing
either one fails the suite with the symptom named.
