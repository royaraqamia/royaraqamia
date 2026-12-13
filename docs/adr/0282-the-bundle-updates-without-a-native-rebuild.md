# The bundle updates without a native rebuild

The app ships its member screens in the APK ([ADR-0281](0281-the-android-app-ships-the-bundled-web.md)),
so a copy fix, a list fix or a rate label would otherwise wait for a release. This tree merges about
190 changes a week; the app would be visibly behind the site, and that lag is the one thing users
notice about a bundled app. The pieces already exist: the update prompt, `public/android/latest.json`,
`ShellUpdate`/`ShellDownload`/`ShellInstaller`, the version floor and the in-place install
(ADR-0044). Direct distribution means no store policy forbids a JavaScript bundle update, which is
the constraint a Play submission would add.

## The decision

- **The app's assets are their own artifact.** A bundle is `app-bundle-<version>`: the compiled
  `capacitor-web/**` plus its manifest and a hash, published under our origin, versioned
  independently of the shell's `versionCode`.
- **Two versions, two jobs.** `versionCode` names the shell and stays the server's floor; the bundle
  names only the screens. A bundle declares the minimum shell it needs, and a shell below it declines
  the bundle rather than running a document it cannot host.
- **The same channel and the same prompt.** `latest.json` carries the bundle entry beside the APK
  entry, the existing downloader and verifier move it, and the update card is still the user's
  decision — no silent swap.
- **Atomic, and revertible.** The bundle is downloaded to a staging directory, its hash verified, and
  swapped at the next launch. The previous bundle is kept: a bundle that fails to boot is replaced by
  it, never by a remote URL, because the remote URL is the shape this replaced.
- **Only our origin, only our code.** No third-party update service, no injected code from anywhere
  but `royaraqamia.com` over TLS, and no bundle may change native code. A change that needs a plugin,
  a permission or a `versionCode` is an APK release.
- **The floor still retires a shell.** A shell too old for the server is answered with the typed
  `426` and the blocking update card, exactly as today.

## Considered options

- **Rebuild the APK for every change.** Rejected: it makes a copy fix a release, which is the
  cadence cost bundling was supposed to be weighed against.
- **Keep the remote document for the parts that change often.** Rejected: that is the offline floor
  again, for the screens that matter most.
- **A hosted live-update vendor.** Rejected: a third party inside the trust boundary of every
  installed device, for a download and a hash we can serve ourselves.
- **Silent updates.** Rejected: the prompt is the user's decision (ADR-0044), and a bundle that
  changes behaviour without a word is the wrong default.

## Consequences

- **A bad bundle is a fleet-wide failure**, which is why the rollout is staged, the hash is verified
  and the previous bundle is kept. A boot-failure test is evidence, not a nicety.
- **Two version axes to read in a report.** The failure reporter and the perf beacon record both.
- **The release note stays** (ADR-0090): a bundle that changes what a user sees is a change a user
  reads about, even when no APK is cut.
- **`versionCode` keeps its ADR-0043 meaning** for the shell, and stops being the app's whole story.
