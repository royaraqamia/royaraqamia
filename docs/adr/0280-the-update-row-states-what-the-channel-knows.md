# 0280. The update row states what the channel knows

## Status

Accepted (2026-12-13). Applies [ADR 0043](0043-the-shell-versions-itself-and-announces-it.md)'s
channel and [ADR 0114](0114-the-update-card-is-the-apps-alone.md)'s "where a person
acts" to the account row; it does not move the card.

## Context

`/account` inside the Android shell drew the update check as one button with a
`<p>` underneath it. The shape shipped a list of small untruths and one hang:

- **The check ran only on a tap**, so the row was blank until asked, and the
  answer was forgotten on the next visit. The shell itself checks on launch and
  every six hours; the page is where a member looks when they want to know now.
- **`fetchShellManifest` had no deadline.** A stalled connection left the button
  disabled on «جاري التَّحقُّق…» until the document was reloaded. `use-pwa.ts`
  already had the `settledBy` pattern for exactly this; the row did not use it.
- **The row kept its own copy of the channel.** It called `fetchShellManifest`
  directly while `loadShellUpdate` had already read the same manifest for the
  load's web take, so one bit cost two requests and two sources of truth.
- **«أنت على أحدث إصدار» was said for a staged release.** `updatePending` is
  false below a 100% rollout by design (the page cannot know the device's
  cohort), and the row read that false as "current". A device the release had
  not reached yet was told it was on the newest build.
- **The manifest's `notes` and `sizeBytes` were dropped**, although
  `public/android/latest.json` has carried them since the release cut began
  writing them. ADR-0114 removed the note from the native card because a dialog
  is not a reading surface; ADR-0124 removed the changelog page; the account row
  is the surface that is left.
- **The answer lived outside the card.** An empty `<p>` has no height, so the
  rows below jumped when text arrived, and the sentence read as detached from
  the control it described.

## Decision

1. **One state machine, and the row is a view of it.** `shell-update.ts` owns
   `ShellUpdateSnapshot` — status, installed version, the manifest it read, when
   it read it, and why it failed — and `checkShellUpdate` is the only reader.
   `use-shell-update.ts` exposes it through `useSyncExternalStore`, the pattern
   the store was already built for, and the row renders it. The load's web take
   reads the same snapshot, and both share one in-flight read.
2. **The row checks when it appears and when the document returns**, at most
   once every five minutes, and a tap always forces a read. An automatic check
   is **read-only**: it never asks for the native card, because an offer the
   user put off must not return by itself.
3. **A newer APK that is not on offer reads `waiting`**, not `current`: a rollout
   below 100%, or a manifest URL the shell would refuse. The sentence is «لا
   تحديث متاح الآن». A floor is the exception — the site refuses that build's
   routes, so it is `available` whatever the rollout says, which is the one point
   where `updatePending` now includes the floor.
4. **The answer has a deadline and a reason.** A read stops after eight seconds
   and reports `offline`, `timeout`, `http`, `parse` or `network`; the row says
   «لا يوجد اتصال بالإنترنت» for the first and one sentence for the rest, because
   a member cannot act on the difference between a 404 and a body that is not
   JSON.
5. **The row shows the release, not only its existence.** The installed version
   and the published one, the download size, and `latest.json`'s note. The
   numbers keep `ShellUpdate.formatSize`'s binary megabytes and the repository's
   ASCII digits; «آخر تحقّق» is written by hand rather than `Intl`, whose Arabic
   locale renders Arabic-Indic digits by default.
6. **One button, and the trailing label is the action.** The whole row is the
   control — «تحقّق» on a read, «تحديث» on an offer, «إعادة المحاولة» after a
   failure — so there is no nested interactive element and no split tap target.
   The changing sentence is announced from a visually hidden live region beside
   the button, where a live region is not flattened into the button's name.

## Consequences

- The account row and the load's web take make one read per five minutes
  instead of two per document, and a browser's read still never happens.
- `updatePending` is "available, including a floor", not "behind the rollout".
  The web take stands down for a required update too, which is the direction a
  floor already had.
- `ShellManifest` gains `notes`, `sizeBytes` and `releasedAt`. No wire change:
  `latest.json` already carries them, and the parser stays defensive.
- `fetchShellManifest` keeps its `null` answer for the two surfaces that only
  need the APK link; `readShellManifest` is what a caller uses when it has to say
  why.
- The copy lives in the component. There is no second client: the `account`
  surface is still `enabled: false`, and the shell draws this page as a document.
- A shell that cannot name its version (bridge present, no user-agent token) is
  reported as a failed check on a tap, and stays quiet on a load. It is below the
  floor, so the site's `426` is what actually reaches it.

## Alternatives considered

- **Keep the local status and add a deadline.** The smallest diff, and it leaves
  the second reader, the missing staged state and the discarded note in place.
- **Let the automatic check open the card when it finds an update.** It would
  make a dismissed offer return on the next foreground, which is the one thing
  ADR-0114 says a question cannot do.
- **Show the rollout percentage.** It is an internal release mechanism, and the
  page still cannot tell which cohort it is in; «لا تحديث متاح الآن» is the whole
  of what the page honestly knows.
- **Persist «آخر تحقّق» across visits.** A stored time can contradict the
  freshness window the page just applied. The in-document time plus the
  five-minute recheck is always true, which is what the label is for.
- **A separate trailing «تحديث» button.** It splits the row's target and puts an
  interactive element inside one; the row is the control in the pattern this
  page already uses.
