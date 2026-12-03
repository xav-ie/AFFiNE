#!/usr/bin/env bash
set -euo pipefail

run_timed() {
  local label=$1 started=$SECONDS status=0
  shift
  echo "$(date -u +%FT%TZ) Start $label"
  "$@" || status=$?
  echo "$(date -u +%FT%TZ) $label=$((SECONDS - started)) status=$status"
  return "$status"
}

report_task() {
  set +m
  local label=$1 status=0
  shift
  "$@" || status=$?
  printf '%s %s\n' "$label" "$status" >&3
  return "$status"
}

cancel_tasks() {
  local pid
  for pid in "$build_pid" "$simulator_pid"; do
    if [ -n "$pid" ]; then
      kill -TERM -- "-$pid" 2>/dev/null || true
    fi
  done
  sleep 0.1
  for pid in "$build_pid" "$simulator_pid"; do
    if [ -n "$pid" ]; then
      kill -KILL -- "-$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
}

run_build_and_simulator() {
  local label status
  mkfifo "$build_dir/completed"
  exec 3<>"$build_dir/completed"

  # Keep each worker and its children in one process group.
  set -m
  report_task swift_build "$1" &
  build_pid=$!
  report_task sim_boot "$2" &
  simulator_pid=$!
  set +m

  for _ in 1 2; do
    read -r label status <&3
    if [ "$status" -ne 0 ]; then
      echo "::error::$label failed with status $status" >&2
      cancel_tasks
      build_pid= simulator_pid=
      exec 3>&-
      return "$status"
    fi
  done
  wait "$build_pid" "$simulator_pid"
  build_pid= simulator_pid=
  exec 3>&-
}

finish() {
  local status=$? cleanup_status=0 simulator_env
  trap - EXIT INT TERM
  if [ -n "$build_pid$simulator_pid" ]; then
    cancel_tasks
  fi
  if [ -s "$build_dir/simulator" ]; then
    simulator_env="SIM_UDID=$(cat "$build_dir/simulator")"
    if ! grep -Fxq "$simulator_env" "$GITHUB_ENV" 2>/dev/null; then
      printf '%s\n' "$simulator_env" >> "$GITHUB_ENV" || cleanup_status=$?
    fi
  fi
  rm -rf "$build_dir" || cleanup_status=$?
  if [ "$status" -eq 0 ]; then
    status=$cleanup_status
  fi
  echo "$(date -u +%FT%TZ) total_step_s=$((SECONDS - step_started)) status=$status"
  exit "$status"
}

find_simulator() {
  xcrun simctl list devices available -j | python3 -c '
import json, sys

requested = sys.argv[1]
devices = json.load(sys.stdin)["devices"]
for runtime, group in sorted(devices.items(), reverse=True):
    if "iOS" not in runtime:
        continue
    for device in group:
        matches = device["udid"] == requested if requested else "iPhone" in device["name"]
        if device.get("isAvailable") and matches:
            print(device["udid"], device["state"])
            sys.exit(0)
sys.exit("No matching iOS Simulator is available.")
' "${IOS_HOST_SIMULATOR_UDID:-}" > "$build_dir/device"
}

boot_simulator() {
  local udid=$1 state=$2 output status=0
  case "$state" in
    Shutdown)
      output=$(xcrun simctl boot "$udid" 2>&1) || status=$?
      if [ "$status" -ne 0 ]; then
        printf '%s\n' "$output" >&2
        if ! grep -Exq 'Unable to boot device in current state: (Booted|Booting)' <<< "$output"; then
          return "$status"
        fi
      fi
      ;;
    Booted|Booting) ;;
    *) echo "Unexpected Simulator state $state for $udid" >&2; return 1 ;;
  esac
  xcrun simctl bootstatus "$udid" -b
}

prepare_simulator() {
  local udid state
  run_timed simctl_list_s find_simulator || return "$?"
  read -r udid state < "$build_dir/device" || return "$?"
  printf '%s\n' "$udid" > "$build_dir/simulator" || return "$?"
  printf 'SIM_UDID=%s\n' "$udid" >> "$GITHUB_ENV" || return "$?"
  run_timed simctl_boot_s boot_simulator "$udid" "$state"
}

build_archive() {
  local archive_bytes
  if [ -z "${IOS_HOST_ARCHIVE:-}" ]; then
    (
      cd packages/frontend || exit "$?"
      CARGO_ENCODED_RUSTFLAGS="" \
        CARGO_PROFILE_DEV_DEBUG="${CARGO_PROFILE_DEV_DEBUG:-0}" \
        CARGO_INCREMENTAL="${CARGO_INCREMENTAL:-0}" \
        run_timed cargo_build_s cargo build --locked -p affine-ios-host --target aarch64-apple-ios-sim
    ) || return "$?"
  fi
  test -s "$archive" || return "$?"
  archive_bytes=$(stat -f '%z' "$archive") || return "$?"
  echo "iOS staticlib libaffine_ios_host.a bytes: $archive_bytes"
  test "$archive_bytes" -le 650000000
}

write_entry() {
  local source=$1
  {
    printf '@testable import AffineShared\n'
    printf '#sourceLocation(file: "%s", line: 1)\n' "$source"
    cat "$source"
  } > "$build_dir/entry-${source##*/}"
}

compile_entries() {
  local status app_pid smoke_pid
  mkfifo "$build_dir/entries" || return "$?"
  exec 4<>"$build_dir/entries" || return "$?"
  compile_entry AffineIosHost AppDelegate &
  app_pid=$!
  compile_entry IosHostS3SmokeTest IosHostS3SmokeTest &
  smoke_pid=$!

  for _ in 1 2; do
    read -r status <&4 || return "$?"
    if [ "$status" -ne 0 ]; then
      return "$status"
    fi
  done
  wait "$app_pid" "$smoke_pid"
  exec 4>&-
}

compile_entry() {
  local status=0
  swiftc "${swift_flags[@]}" -parse-as-library -I "$build_dir" -module-name "$1" \
    -c "$build_dir/entry-$2.swift" -o "$build_dir/$2.o" || status=$?
  printf '%s\n' "$status" >&4
  return "$status"
}

link_swift() {
  local sdk f
  local -a sources swift_flags link_flags
  sdk=$(xcrun --sdk iphonesimulator --show-sdk-path) || return "$?"
  # Use a named C module so a Swift import does not load a bridging PCH.
  printf 'module AffineMobileHost { header "%s/%s/include/affine_mobile_host.h" export * }\n' \
    "$PWD" "$host_dir" > "$build_dir/AffineMobileHost.modulemap" || return "$?"
  swift_flags=(
    -sdk "$sdk"
    -target arm64-apple-ios16.0-simulator
    -Xcc "-fmodule-map-file=$build_dir/AffineMobileHost.modulemap"
    -Xfrontend -import-module -Xfrontend AffineMobileHost
  )
  link_flags=(
    -sdk "$sdk"
    -target arm64-apple-ios16.0-simulator
    -framework UIKit
    -framework QuartzCore
    -framework Metal
    -framework WebKit
    -framework PDFKit
    -framework CoreText
    -framework CoreGraphics
    -framework CoreVideo
    -framework CoreFoundation
    -framework Foundation
    -framework UniformTypeIdentifiers
    -framework StoreKit
    -framework AuthenticationServices
  )

  sources=()
  for f in "$host_dir"/Sources/*.swift; do
    case "${f##*/}" in
      AppDelegate.swift) continue ;;
    esac
    sources+=("$f")
  done
  run_timed swift_shared_compile_s swiftc "${swift_flags[@]}" \
    -whole-module-optimization -enable-testing -parse-as-library -module-name AffineShared \
    -emit-module -emit-module-path "$build_dir/AffineShared.swiftmodule" \
    -c "${sources[@]}" -o "$build_dir/AffineShared.o" || return "$?"

  write_entry "$host_dir/Sources/AppDelegate.swift" || return "$?"
  write_entry "$host_dir/tests/IosHostS3SmokeTest.swift" || return "$?"
  run_timed swift_entry_compile_s compile_entries || return "$?"

  run_timed ld_app_s swiftc "${link_flags[@]}" "$build_dir/AffineShared.o" \
    "$build_dir/AppDelegate.o" "$archive" -o "$build_dir/AffineIosHost" || return "$?"
  nm -gjU "$build_dir/AffineIosHost" | grep -Fx _main || return "$?"
  bash "$host_dir/scripts/package-sim-app.sh" --binary "$build_dir/AffineIosHost" "$build_dir" || return "$?"
  test "$(plutil -extract CFBundleExecutable raw "$app_bundle/Info.plist")" = AffineIosHost || return "$?"
  codesign --verify "$app_bundle" || return "$?"

  run_timed ld_smoke_s swiftc "${link_flags[@]}" "$build_dir/AffineShared.o" \
    "$build_dir/IosHostS3SmokeTest.o" "$archive" -o "$build_dir/IosHostS3SmokeTest" || return "$?"
  nm -gjU "$build_dir/IosHostS3SmokeTest" | grep -Fx _main || return "$?"

  # Allow the host to sample the Simulator test process.
  cat > "$build_dir/smoke-entitlements.plist" <<'PLIST' || return "$?"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.get-task-allow</key>
  <true/>
</dict>
</plist>
PLIST
  codesign --force --sign - --entitlements "$build_dir/smoke-entitlements.plist" "$build_dir/IosHostS3SmokeTest"
}

run_smoke() {
  SIMCTL_CHILD_NSUnbufferedIO=YES python3 - "$SIM_UDID" "$build_dir/IosHostS3SmokeTest" <<'PYTHON'
import re
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

construction_done = threading.Event()
smoke = subprocess.Popen(
    ["xcrun", "simctl", "spawn", sys.argv[1], sys.argv[2]],
    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
)

def main_thread_stack(path):
    in_graph = False
    stack = []
    thread_header = re.compile(r"^ {4}\d+ Thread_")
    with path.open(errors="replace") as report:
        for line in report:
            if line.startswith("Call graph:"):
                in_graph = True
            elif in_graph and thread_header.match(line):
                if stack:
                    break
                if "com.apple.main-thread" in line:
                    stack.append(line.rstrip())
            elif stack:
                if not line.strip():
                    break
                if len(stack) == 120:
                    stack.append("Main thread stack truncated after 120 lines.")
                    break
                stack.append(line.rstrip())
            elif in_graph and not line.startswith(" "):
                break
    return "\n".join(["Call graph:", *stack]) if stack else ""

def sample_slow_construction(pid):
    if construction_done.wait(timeout=5):
        return
    print(f"Controller construction exceeds 5s. Sample smoke PID {pid}.", flush=True)
    try:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "smoke.sample"
            result = subprocess.run(
                ["/usr/bin/sample", pid, "1", "-mayDie", "-file", str(path)],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, errors="replace", timeout=60,
            )
            if result.returncode:
                print(f"Smoke stack sample failed ({result.returncode}): {result.stdout.strip()}", flush=True)
                return
            stack = main_thread_stack(path)
            if stack:
                sys.stdout.write(stack + "\n")
                sys.stdout.flush()
            else:
                print("Smoke stack sample has no main thread stack.", flush=True)
    except (OSError, subprocess.TimeoutExpired) as exc:
        print(f"Smoke stack sample failed: {exc}", flush=True)

sampler = None
with smoke.stdout:
    for line in smoke.stdout:
        if "[2/7] Constructed MetalHostViewController" in line:
            construction_done.set()
        print(line, end="", flush=True)
        start = re.search(r"START \[2/7\].* pid=([1-9][0-9]*)$", line)
        if start and sampler is None:
            sampler = threading.Thread(target=sample_slow_construction, args=(start[1],))
            sampler.start()
construction_done.set()
if sampler is not None:
    sampler.join()
status = smoke.wait()
sys.exit(status if status >= 0 else 128 - status)
PYTHON
}

check_app_launch() {
  local bundle_id
  bundle_id=$(plutil -extract CFBundleIdentifier raw "$app_bundle/Info.plist") || return "$?"
  xcrun simctl install "$SIM_UDID" "$app_bundle" || return "$?"
  xcrun simctl launch "$SIM_UDID" "$bundle_id" || return "$?"
  xcrun simctl terminate "$SIM_UDID" "$bundle_id" || return "$?"
  xcrun simctl uninstall "$SIM_UDID" "$bundle_id"
}

main() {
  step_started=$SECONDS
  : "${GITHUB_ENV:?Set GITHUB_ENV to the file for Simulator shutdown.}"
  local status

  cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." || return "$?"
  host_dir=packages/frontend/hosts/ios
  archive=${IOS_HOST_ARCHIVE:-packages/frontend/target/aarch64-apple-ios-sim/debug/libaffine_ios_host.a}
  build_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/ios-host.XXXXXXXX")
  app_bundle="$build_dir/AffineIosHost.app"
  build_pid= simulator_pid=
  trap finish EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  build_archive
  run_build_and_simulator link_swift prepare_simulator

  SIM_UDID=$(cat "$build_dir/simulator")
  echo "Run iOS smoke tests on Simulator $SIM_UDID"
  if run_timed smoke_7_of_7_s run_smoke; then
    echo "Seven iOS smoke tests passed"
  else
    status=$?
    echo "::warning::IosHostS3SmokeTest exited with status $status. Read the last 2m of Simulator WebKit logs." >&2
    perl -e 'alarm 15; exec @ARGV' -- xcrun simctl spawn "$SIM_UDID" log show \
      --last 2m \
      --style compact \
      --predicate 'subsystem BEGINSWITH "com.apple.WebKit" OR process CONTAINS "WebContent" OR process CONTAINS "Networking" OR process CONTAINS "IosHostS3SmokeTest"' \
      2>&1 | tail -n 200 >&2 || true
    return "$status"
  fi

  run_timed app_launch_s check_app_launch
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
