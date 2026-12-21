#!/usr/bin/env bash
# Runs the emulator device tests and collects artifacts (see
# docs/mobile/device-tests.md). The workflow invokes this as one command because
# android-emulator-runner executes each script line separately.
set -euo pipefail

EXPECTED_PAGE_SIZE="${1:?expected page size (4096 or 16384) is required}"
ARTIFACTS=android/app/build/outputs/device-tests

PAGE_SIZE="$(adb shell getconf PAGE_SIZE | tr -d '\r')"
echo "Emulator page size: ${PAGE_SIZE:-unknown}"
if [ -z "$PAGE_SIZE" ]; then
  echo "Could not read the emulator page size." >&2
  exit 1
fi
if [ "$PAGE_SIZE" != "$EXPECTED_PAGE_SIZE" ]; then
  echo "Expected page size $EXPECTED_PAGE_SIZE, got $PAGE_SIZE" >&2
  exit 1
fi

mkdir -p "$ARTIFACTS/screenshots"
set +e
./android/gradlew -p android :app:connectedDebugAndroidTest --console=plain
STATUS=$?
set -e

adb logcat -d > "$ARTIFACTS/logcat.txt" 2>&1 || true
for f in $(adb shell run-as com.royaraqamia.app ls cache/device-screenshots 2>/dev/null | tr -d '\r' | grep '\.png$' || true); do
  adb exec-out run-as com.royaraqamia.app cat "cache/device-screenshots/$f" > "$ARTIFACTS/screenshots/$f" || true
done
adb exec-out screencap -p > "$ARTIFACTS/screenshots/final-state.png" || true

exit "$STATUS"
