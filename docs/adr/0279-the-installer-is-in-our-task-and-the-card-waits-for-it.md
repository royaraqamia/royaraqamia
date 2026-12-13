# 0279. The installer is in our task, and the card waits for it

## Status

Accepted (2026-12-13). Amends the last step of
[ADR 0044](0044-the-shell-installs-its-own-update.md) and the frame ownership of
[ADR 0114](0114-the-update-card-is-the-apps-alone.md). Reported against the
installed shell; the on-device confirmation is the owner's drill (see below).

## Context

ADR 0114 gave the frame two jobs the platform dialog did not have: it brings
itself to the front to be seen over the document, and it hands the destination
back when the card is answered. `Idle` is the one state that means "answered":
it is what releases the hand-off (`ShellUpdateUiState.holdsFrame`).

Handing the APK to the platform installer also ends the card, and the code did
that and the release in the same main-thread block:

```kotlin
ShellInstaller.offer(activity, apk)      // ACTION_VIEW + … | FLAG_ACTIVITY_NEW_TASK
state = ShellUpdateUiState.Idle          // → handOver() → MainActivity
```

Two things follow, and together they put the install behind the app:

- `FLAG_ACTIVITY_NEW_TASK` on the install intent gives the installer a **task of
  its own**. The flag is what a `Context` without a task needs; from an
  `Activity` it only separates the installer from the activity that opened it,
  and a separate task is a task the app can be raised above.
- `Idle` in the same frame runs the frame's own `LaunchedEffect`, which opens the
  document (`handOver()` → `MainActivity`) in the app's task — the task now
  sitting _under_ the installer's.

Which window wins is a race between our next recomposition and the installer's
first draw, so it depends on the device: the emulator drill in
`docs/mobile/android-shell.md` saw the install screen, and a device report saw the
app come back on top of it. Both outcomes were possible from the same code.

## Decision

**The installer is started in this activity's task.** `ShellInstaller.offer`
drops `FLAG_ACTIVITY_NEW_TASK` from both spellings (`ACTION_VIEW` and the
`ACTION_INSTALL_PACKAGE` fallback) and keeps `FLAG_GRANT_READ_URI_PERMISSION`.
The installer is then stacked above the shell in our own task, which is where the
person expects the next screen — and nothing can be raised over it from below.

**An answered card is not an installed update.** `ShellUpdateUiState.Installing`
is entered the moment the installer is opened: it holds the frame, draws
nothing, and cannot be dismissed. Only the app coming back ends it. If the
process was replaced by the new APK this code never runs again; if the person
cancelled the prompt, or the install was refused, `resume()` draws the card again
from the newest manifest answer, so the offer is still there for a second
attempt or a «لاحقًا».

**A card cannot redraw itself while the installer is up.** `publish()` keeps the
same hold it already had for a download in flight: a manifest answer that arrives
while the installer owns the screen is remembered, not drawn, so it cannot ask
the frame to come forward over the installer.

## Consequences

- A cancelled or refused install returns to the card, not to the document. That
  is the visible change: the app comes back where the user left it, with the
  offer still standing.
- The screen after a successful install is the new APK's own first launch, as
  before; `PACKAGE_REPLACED` and the version code are unchanged.
- The permission path is untouched: no "install unknown apps" grant still opens
  that setting, restarts the process, and installs on the second tap.
- **What this does not claim.** The ordering above is read from the code, not
  measured on a device. The drill tables keep their emulator readings, and the
  row that matters — the install screen appearing in front on a real device,
  with the app behind it and no task switch — is owed by the owner's next drill.
  Until then the ADR says what the code now prevents, not what a device showed.

## Considered Options

- **Keep `NEW_TASK` and only hold the frame.** Fewer changes, and it fixes the
  reported race by removing the hand-off. Rejected: it leaves the installer in a
  second task, which a user can reach only through recents when anything else
  raises the app, and the task split buys nothing we need.
- **Bring the shell back when the installer returns, instead of a new state.**
  That is what `Idle` already did, and it is the bug: returning from the
  installer is not the same event as the card being answered.
- **Start the installer from the application `Context` with `NEW_TASK`.** The
  conventional recipe for starting a system activity from a service or a
  receiver. Rejected because this call has an `Activity`: using the task-owning
  context is why the flag is not needed at all.
