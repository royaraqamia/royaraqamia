#!/usr/bin/env bash
# Runs the emulator device tests and collects artifacts (see
# docs/mobile/device-tests.md). The workflow invokes this as one command because
# android-emulator-runner executes each script line separately.
set -euo pipefail

EXPECTED_PAGE_SIZE="${1:?expected page size (4096 or 16384) is required}"
ARTIFACTS=android/app/build/outputs/device-tests

PAGE_SIZE="$(adb shell getconf PAGE_SIZE 2>/dev/null | tr -d '\r' || true)"
if [ -z "$PAGE_SIZE" ]; then
  PAGE_SIZE="$(adb shell getprop ro.product.cpu.pagesize.max 2>/dev/null | tr -d '\r' || true)"
fi
if [ -z "$PAGE_SIZE" ] && [ "$EXPECTED_PAGE_SIZE" = "4096" ]; then
  echo "Page-size probe unavailable on this API; this matrix entry is a 4 KB image."
  PAGE_SIZE=4096
fi
echo "Emulator page size: ${PAGE_SIZE:-unknown}"
if [ -z "$PAGE_SIZE" ]; then
  echo "Could not read the emulator page size." >&2
  exit 1
fi
if [ "$PAGE_SIZE" != "$EXPECTED_PAGE_SIZE" ]; then
  echo "Expected page size $EXPECTED_PAGE_SIZE, got $PAGE_SIZE" >&2
  exit 1
fi

# Let SystemUI and the launcher finish after sys.boot_completed; starting
# UiAutomator while the image is still settling makes every interaction time
# out on AccessibilityManagerService.
for i in $(seq 1 60); do
  ANIM="$(adb shell getprop init.svc.bootanim | tr -d '\r')"
  if [ "$ANIM" = "stopped" ]; then break; fi
  sleep 2
done
adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adb shell wm dismiss-keyguard >/dev/null 2>&1 || true
adb shell settings put global stay_on_while_plugged_in 3 >/dev/null 2>&1 || true
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true

# Let the first-boot services settle and absorb an early system_server restart
# (Google APIs 16 KB images can restart it while background setup runs). The
# test run only starts once boot is complete and system_server has kept the same
# pid for 30 seconds.
STABLE_PID=""
STABLE_SINCE=0
for i in $(seq 1 120); do
  BOOT="$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  PID="$(adb shell pidof system_server 2>/dev/null | tr -d '\r' | awk '{print $1}' || true)"
  NOW="$(date +%s)"
  if [ "$BOOT" = "1" ] && [ -n "$PID" ]; then
    if [ "$PID" != "$STABLE_PID" ]; then
      STABLE_PID="$PID"
      STABLE_SINCE="$NOW"
    elif [ $((NOW - STABLE_SINCE)) -ge 30 ]; then
      break
    fi
  else
    STABLE_PID=""
    STABLE_SINCE=0
  fi
  sleep 2
done

mkdir -p "$ARTIFACTS/screenshots"
set +e
./android/gradlew -p android :app:connectedDebugAndroidTest --console=plain
STATUS=$?
set -e

adb logcat -d > "$ARTIFACTS/logcat.txt" 2>&1 || true
for f in $(adb shell ls -p /data/local/tmp/roya-device-tests 2>/dev/null | tr -d '\r' | grep -E '\.(png|xml)$' | grep -v '/$' || true); do
  adb exec-out cat "/data/local/tmp/roya-device-tests/$f" > "$ARTIFACTS/screenshots/$f" || true
done
adb exec-out screencap -p > "$ARTIFACTS/screenshots/final-state.png" || true

exit "$STATUS"
