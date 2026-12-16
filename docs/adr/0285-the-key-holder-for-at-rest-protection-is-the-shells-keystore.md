# 0285. The key holder for at-rest protection is the shell's Keystore

**Status:** accepted 2026-12-16. Answers the at-rest question left open by
[ADR-0268](0268-the-device-is-the-first-paint-for-a-members-screen.md) and applies it to the
bundled document of [ADR-0281](0281-the-android-app-ships-the-bundled-web.md). Work order:
[#2584](https://github.com/royaraqamia/royaraqamia/issues/2584). Related:
[ADR-0028](0028-owned-data-is-local-first.md), [ADR-0084](0084-the-device-diagnostics-page-is-withdrawn.md),
[ADR-0138](0138-a-queued-link-password-is-sealed-on-the-device.md),
[ADR-0157](0157-one-session-two-clients.md).

## Context

ADR-0268 stores a member's screen reads on the device in three tiers, and `sensitive: true` keeps
the personal ones out of the synchronous `localStorage` snapshot. The durable copy is still
plaintext in the identity-partitioned IndexedDB `readcache__<identity>`. Already in that class are
the memory page's health, legal and financial facts, the notification feed, the blocked-members
list, MCP connections, the app store's catalogue and connections, private news sources and
preferences, and the coding lists. They are not the only things the device keeps: ten Local Store
products hold owned rows and outboxes, chats hold messages and attachments, drafts hold unsent
words, chrome holds small account caches in `localStorage`, and the auth seam holds a refresh
token.

ADR-0268 deliberately did not encrypt the web cache. A key stored on the same origin does not
defend against script running on that origin, nor against someone with the unlocked device, and it
would only add cryptography that looks like a boundary without being one. That is a decision about
the web's threat model. It did not prove the boundary was right for every class, and it did not
name what happens once the document lives inside the Android shell.

ADR-0281 changed that setting. The bundled app serves its member documents from
`https://localhost`, so every sensitive read is now cached inside the app's own WebView. On the
native side, the auth seam from phase 7 ([#2509](https://github.com/royaraqamia/royaraqamia/issues/2509))
already holds a non-exportable AndroidKeyStore AES-256-GCM key under the alias
`rr-session-refresh`; it seals the refresh token and the pending PKCE verifier. If the bundled
cache chose a different key, a rotation or migration would have two stories, and the two would
drift.

## Decision

**Stored data has one of three at-rest decisions, and only the Android shell has a key holder
outside the origin.** The three classes and their storage decisions are below.

| Class                      | Data and examples                                                                                                                                                                                                                                                                                                                                                   | Web (`royaraqamia.com`)                                                                                                                                                                                                                                    | Bundled shell (`https://localhost`)                                                                                                                                                                                                                                                                        | Lifecycle                                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Never persisted**        | Access token and Bearer header; sign-in password in flight; live search/query text; authorization truth such as `isAdmin`; transient UI state; the in-memory `useCachedRead` tier and `persist: false` reads such as follow state                                                                                                                                   | Memory only; lost on reload or process death.                                                                                                                                                                                                              | Memory only; lost on reload or process death.                                                                                                                                                                                                                                                              | Never written to a durable store. The refresh token never crosses into page memory (ADR-0157, #2509).                                                                                                                          |
| **Plaintext per identity** | Non-sensitive screen reads: `useCachedRead` entries without `sensitive: true` (usage and plan cards, assistant home, coding lists, comments, and the other device reads named in `perf/surfaces.json`)                                                                                                                                                              | Plaintext `readcache__<identity>` IndexedDB, plus an identity-scoped trimmed `localStorage` snapshot where the surface uses one.                                                                                                                           | Plaintext in the WebView's IndexedDB and `localStorage` snapshot, the same path as the web. The bundled cache is this row when it is not sensitive.                                                                                                                                                        | Sign-out/expiry clears pointer, memory and snapshots; the durable rows stay under the old identity's namespace, which the cleared pointer no longer opens (ADR-0084, ADR-0268).                                                |
| **Plaintext per identity** | Owned Local Store rows, outboxes, chats and messages, attachments, drafts, notes, flashcards, product snapshots (`<product>__<identity>` IndexedDB)                                                                                                                                                                                                                 | Plaintext in the identity's Local Store. The browser-managed auth cookie is the exception below, not this row.                                                                                                                                             | Plaintext in the WebView's identity Local Store. The legacy Kotlin SQLite stores are the same class and remain switched off (ADR-0281).                                                                                                                                                                    | Sign-out keeps the account namespace on disk by design (ADR-0028, ADR-0084); a shared device's next user reaches the guest namespace, not these rows.                                                                          |
| **Plaintext per identity** | Small account chrome and device records in `localStorage`: session profile card (name, avatar, bio), badge counts, account homepage strip, plan caps and usage counters, assistant snapshot, durable turn cursor, view return, submission receipts; plus unpartitioned guest/public rows and preferences (appearance, athkar counts, Quran position, emoji recents) | Plaintext under the account id or the public/guest scope; public rows are the same for every reader and guest rows sit in the guest scope.                                                                                                                 | Plaintext for the same keys in the WebView; the profile card and badge counts clear on sign-out/expiry, while account-keyed preferences stay under the account id and are not shown to a guest or another account.                                                                                         | Account-keyed chrome leaves beside the identity pointer on both sign-out paths and expiry, and the remaining account-keyed entries stay under that account id; public and device preferences intentionally survive a sign-out. |
| **Device-held protection** | **Sensitive screen reads**: every persisted read marked `sensitive: true` — the memory facts, notification feed, blocked members, MCP connections/store/connected apps, and private news preferences and sources                                                                                                                                                    | **Plaintext per identity in `readcache__<identity>` IndexedDB**, never in a `localStorage` snapshot. Accepted limitation: the web has no key holder off the origin, so it does not claim at-rest protection against forensics.                             | **Keystore-backed cache**: the durable copy is ciphertext in the shell's app-private native store, keyed by identity, through the existing `rr-session-refresh` holder; no plaintext WebView IndexedDB or `localStorage` copy. Work order [#2584](https://github.com/royaraqamia/royaraqamia/issues/2584). | Sign-out, expiry, account switch and a refused refresh delete the leaving identity's native partition and clear memory; the web keeps the old identity's durable rows under the cleared pointer as above.                      |
| **Device-held protection** | **Credentials**: session refresh token and pending PKCE verifier; queued LinkSnap password and IME rewrite credential in the native Kotlin paths (ADR-0138, ADR-0220)                                                                                                                                                                                               | The browser's cookie jar holds the `@supabase/ssr` session cookie; it is platform-managed rather than app script storage, and sign-out/expiry clears it. The web Outbox's queued LinkSnap password stays plaintext in the Local Store as ADR-0138 records. | Refresh token and PKCE verifier are sealed with AndroidKeyStore alias `rr-session-refresh` in private preferences; the refresh token never crosses into page memory. LinkSnap's queued password uses its own `rr-linksnap-link-password` alias by ADR-0138. The access token is never persisted.           | Sign-out and a refused refresh clear the sealed session and PKCE verifier; a lost or invalidated key is treated as no session and requires sign-in. Key rotation has one holder-level story shared with the cache.             |

### The bundled cache and the key holder

The bundled shell's sensitive class is the row marked device-held protection, not a fourth design:
the cache and the auth seam share one AndroidKeyStore holder. The implementation issue
[#2584](https://github.com/royaraqamia/royaraqamia/issues/2584) scopes it.

- **One key holder.** The sensitive cache reuses the existing non-exportable AES-256-GCM key alias
  `rr-session-refresh` through the existing Keystore cipher. It does not add a second alias, a
  key derived from the origin, or a key written to JavaScript storage. The refresh token, PKCE
  verifier and sensitive cache therefore have one generation, one rotation and one key-loss story.
- **Native durable tier, not WebView storage.** When the bundle runs in a shell with the bridge,
  a `sensitive: true` read's durable copy is a sealed entry in an app-private native store
  addressed by `(identity, key, version)`; the page keeps only its memory tier, and the
  `localStorage` snapshot remains forbidden. The shell's bridge is reachable only from the
  bundled origin. Non-sensitive reads and the Local Store products keep the existing WebView path.
- **Fallback to the web path.** A browser, the remote origin, and an older shell hosting a newer
  bundle without the bridge use the existing plaintext IndexedDB path, because that shell has no
  key holder to offer. A bridge-capable shell whose Keystore refuses to seal or open never falls
  back to plaintext: the write is dropped and the read behaves as a cache miss. If the key is
  invalidated or lost, the affected identity's native cache rows are discarded.
- **Rotation.** The holder owns the storage generation. Rotating the key re-seals the small auth
  blobs (refresh token, PKCE verifier) under the new generation and discards the sensitive cache
  rather than migrating it, because a cache refills from the network. If the old key cannot open
  them, the session is gone and the member signs in again; no stale-generation blob is painted.
- **Migration from today's plaintext cache.** Existing `readcache__*` IndexedDB rows do not record
  which entries were sensitive, so they are not re-encrypted in place. The first launch of a
  bridge-capable bundle deletes the bundle origin's `readcache__*` databases once and starts the
  native cache empty; the disposable reads refill from the server and no plaintext sensitive copy
  survives in the WebView. A partial purge retries and is visible in the shell's migration state.
  Pre-bundle plaintext read caches at `royaraqamia.com` are not carried across the origin and are
  removed by the ADR-0283 old-origin cleanup rather than imported.

### Sign-out, expiry and the shared device

Sign-out and expiry are one purge path by class, not a promise that a cache is encrypted:

- **Account pointer and chrome.** Both sign-out paths (`signOutSession`, `logout`) and the
  session-expiry branch remove the persisted identity pointer, clear the cached profile and badge
  counts, remove snapshots, clear the in-memory read cache, close the identity's Local Store
  connections, and purge Cache Storage. The cross-tab `purge` channel clears sibling tabs' memory
  and snapshots and drops in-flight reads from before the purge. The next boot paints the guest
  namespace or the sign-in form, never the previous account's chrome.
- **Native sensitive tier and credentials.** In the bundled shell, sign-out, expiry, account
  switch and a native refused refresh delete the leaving identity's row in the native sensitive
  cache and clear the sealed refresh token and pending PKCE verifier. This happens in native code
  even when no document is in front, so the headless drain path follows the same rule. The key
  holder alias is not per-member and is not deleted on sign-out; deleting the member's records is
  what removes access, and a lost key drops the ciphertext with nothing to open it.
- **What remains at rest.** Plaintext-per-identity classes keep the design of ADR-0028 and
  ADR-0084: the old account's Local Store rows and durable non-sensitive read rows remain on disk
  under a namespace the cleared pointer no longer opens. After sign-out a shared device shows a
  guest; it does not erase the previous member's plaintext rows, and someone with browser storage
  access or filesystem access to the profile can still read them. That is the explicit boundary of
  this decision, not an accidental gap.
- **Shared device, honestly stated.** The identity partition stops one signed-in account's UI from
  painting another's rows, and sign-out/expiry removes the pointer, the active copies and the
  native sensitive partition so the next person sees guest or sign-in. The Keystore also raises
  the cost of reading the native sensitive class off a copied profile, but it cannot stop a person
  who is handed the unlocked, still-signed-in device from using the app or reading what the
  document can decrypt while that session is live. Protecting that person is an OS lock or
  per-screen authentication problem, not a storage-format one.

### Device forensics

- **Web.** The browser's IndexedDB and `localStorage` are plaintext at rest. OS full-disk
  encryption, the browser profile's own lock and site-data deletion are the boundary; a forensic
  image, a rooted device or a copied browser profile yields the rows. No same-origin key would
  change that against script on the origin, and storing a key on the same origin would add
  ceremony without a boundary. The web therefore does not claim device-held protection.
- **Bundled shell.** The sensitive class is AES-256-GCM ciphertext under a non-exportable
  AndroidKeyStore key; a copy of the app's private files or a backup carries only ciphertext and
  non-PII metadata. Hardware-backed key storage is used where the device offers it. A key
  invalidated by a device-lock change or a restore to another phone makes the old cache
  unreadable; dropping it is the intended result, just as the auth seam already treats an
  unreadable refresh token as no session. Same-origin script in the bundled document is still
  inside the trust boundary while the app is running, which is why the bridge is restricted to
  the bundled origin and sign-out/expiry closes it.
- **The rest of the device.** Local Store owners (chats, drafts, notes, Flashcards, product rows
  and outboxes) stay plaintext per identity on both clients because they are local-first working
  data and encrypting them would be a separate migration with its own key-holder decision. A
  forensic image of the web or an unlocked shell profile can read them. The classification says
  so instead of implying that only the `sensitive` label is personal.

## Considered options

- **Encrypt the web cache with a same-origin key.** Rejected: script on the origin can read the
  key and the data, a member with the unlocked device can too, and key rotation would have to live
  beside the ciphertext. It would look like a boundary while moving nothing.
- **Use a separate Keystore alias for the read cache.** Rejected: the auth refresh token, PKCE
  verifier and sensitive cache would then have separate generation, rotation and key-loss stories,
  which is the drift the shared-holder work exists to prevent. The cache is still the only holder
  consumer that is cheap to discard, so rotating it can clear the cache without touching the
  session.
- **Protect every cached class, including Local Store rows and drafts.** Rejected for this
  decision: the native bridge would have to become the Local Store's backend for all products,
  changing offline-first reads and writes far beyond the sensitive-read seam. That is a later
  decision with its own migration, not a hidden consequence of encrypting a cache.
- **Rely on the Android app sandbox and WebView storage alone in the shell.** Rejected: the
  app-private profile can be copied off a device through backup or forensics, and the shell
  already has a non-exportable holder for the session. Leaving sensitive reads in plaintext beside
  it would make the shell's at-rest story inconsistent with its own auth seam.
- **Migrate existing plaintext sensitive rows by encrypting them in place.** Rejected: the
  current entries carry no `sensitive` marker, and a cache is disposable. A one-time purge plus a
  fresh native fill has a smaller failure surface than a re-encryption pass that has to guess what
  is sensitive.

## Consequences

- **The web does not change.** Sensitive reads remain plaintext per identity in IndexedDB, keep
  the `localStorage` snapshot exclusion, and gain no crypto code or bundle weight. The web's
  shared-device and forensics limits are now stated instead of implied.
- **The bundled shell gains a native dependency for sensitive reads.** `#2584` adds a small
  app-private native store and an origin-restricted bridge, wires `useCachedRead`/`prefetchRead`
  and boot prune/usage/diagnostics through it, and purges old bundle-origin plaintext cache once.
  An older shell without the bridge keeps the web path until the shell floor moves.
- **`sensitive: true` now has two consequences.** It still keeps a read out of `localStorage`; in
  a bridge-capable bundle it also selects the Keystore-backed durable tier. A new personal read
  should carry the flag, and moving all of it through the hook makes the storage decision follow
  without a second list.
- **The auth seam and the cache share one key lifecycle.** Both use the `rr-session-refresh`
  holder; rotation re-seals auth and discards the cache, and key loss signs the member out and
  clears cached reads. The holder's rotation test and the cache's loss test are the evidence that
  the two stories stay one.
- **Local Store products stay plaintext per identity.** A shared device and a forensic copy can
  still read the previous account's Local Store rows after sign-out; that is ADR-0028's existing
  namespace-not-deletion behavior, and extending device-held protection to those products is a
  future decision, not a claim this ADR makes.

## What this does not decide

- **iOS.** There is no iOS client; its key holder would be a separate decision.
- **Encryption of Local Store products, drafts and outboxes.** This decision only chooses the
  sensitive read class and credentials that already have an off-origin holder.
- **A rotation schedule for the Keystore key.** The holder defines how rotation preserves auth
  and drops the cache; when to trigger a rotation is operational policy.
- **Per-screen or biometric app lock.** The Keystore protects stored ciphertext from a copied
  profile; it does not authenticate the person currently holding the unlocked app.
