#!/usr/bin/env python3

import subprocess
import tempfile
import time
from pathlib import Path


def test_first_failure():
    script = Path(__file__).with_name("check-sim-host.sh").resolve()
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        env_file = root / "env"
        started = time.monotonic()
        result = subprocess.run(
            [
                "bash", "-c", r"""
source "$1"
step_started=$SECONDS
build_dir="$2/work"
GITHUB_ENV="$2/env"
build_pid= simulator_pid=
mkdir "$build_dir"
mkfifo "$build_dir/ready"
trap finish EXIT

fail_swift() {
  read -r _ < "$build_dir/ready"
  return 37
}

boot_slowly() {
  printf '%s\n' test-udid > "$build_dir/simulator"
  sleep 8 &
  local child=$!
  printf '%s\n' "$child" > "$build_dir/ready"
  wait "$child"
}

run_build_and_simulator fail_swift boot_slowly
""",
                "test-check-sim-host", str(script), str(root),
            ],
            capture_output=True, text=True, timeout=2,
        )
        elapsed_ms = round((time.monotonic() - started) * 1000)
        assert result.returncode == 37, (result.stdout, result.stderr, result.returncode)
        assert not (root / "work").exists()
        assert env_file.read_text() == "SIM_UDID=test-udid\n"
        print(f"Exit 37 in {elapsed_ms} ms. Simulator shutdown was registered.")


if __name__ == "__main__":
    test_first_failure()
