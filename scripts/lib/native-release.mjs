/**
 * The app target's release rule (#2503, #2530).
 *
 * A release APK shows the app, never an instrument. The bundle therefore has
 * two rules, and only two:
 *
 * 1. The document at `/` — what the APK opens on a cold start — is the app.
 *    A release whose door is the diagnostics panel is refused here.
 * 2. The diagnostics panel still rides the release bundle, because the owner
 *    has no computer and installs no debug build: phases 6 to 10 read it on the
 *    phone that holds the published APK. It is never the door and never linked
 *    from a member's screen; it is opened by a deliberate gesture
 *    (`frontend/shared/instrument-gesture.ts`), which is the difference between
 *    "not shown" and "not shipped".
 *
 * `check:native-release` is wired into `android:release`, `android:aab`,
 * `android:publish` and the release workflow before Gradle, and `native:build`
 * re-reads it in a production build. A debug build is not gated: it is the same
 * bundle, with the same instrument behind the same gesture.
 */

/** Whether this build is the one a member receives. */
export function isReleaseBuild(env = process.env) {
  return env.NODE_ENV === 'production';
}

/**
 * Everything that makes a release bundle unsafe to ship. Empty means it may.
 *
 * `documents` defaults to the manifest's, because a release keeps every
 * document; the parameter exists so a test can ask about a set.
 */
export function releaseRefusals({ manifest, documents } = {}) {
  const problems = [];
  const manifestDocuments = Array.isArray(manifest?.documents) ? manifest.documents : [];
  const built = Array.isArray(documents) ? documents : manifestDocuments;

  for (const document of manifestDocuments) {
    if (document?.kind !== 'app' && document?.kind !== 'instrument') {
      problems.push(
        `${document?.path ?? '(no path)'} names kind ${String(document?.kind)}, expected app or instrument`
      );
    }
  }

  const door = built.find((document) => document?.path === '/');
  if (!door) {
    problems.push(
      'no document answers /: a release would boot the WebView on a page the bundle does not hold'
    );
  } else if (door.kind !== 'app') {
    problems.push(
      `the document answering / is ${String(door.kind)}, not the app: a release would open the diagnostics panel for every member. Phase 2 builds the door (docs/mobile/bundled-app.md).`
    );
  }

  // The instrument is the programme's only instrument on a phone with no
  // computer and no debug install, so a release that lost it cannot be measured.
  if (!built.some((document) => document?.kind === 'instrument')) {
    problems.push(
      'the bundle carries no instrument: phases 6 to 10 read the diagnostics screen on the published APK, and the owner installs no debug build'
    );
  }

  return problems;
}
