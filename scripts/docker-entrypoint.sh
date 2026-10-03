#!/usr/bin/env bash
set -eu

profile_dir="${AUTOMATION_PROFILE_DIR:-/app/browser-profile}"
mkdir -p "$profile_dir"
# Hold an OS lock for the whole container lifetime before removing stale Chromium locks.
# A second container sharing this profile must never open or clean it concurrently.
exec 9>"$profile_dir/.docker-owner.lock"
if ! flock -n 9; then
  echo 'browser_profile_already_in_use' >&2
  exit 1
fi
rm -f -- "$profile_dir/SingletonLock" "$profile_dir/SingletonCookie" "$profile_dir/SingletonSocket"

export DISPLAY=:99
Xvfb "$DISPLAY" -screen 0 1280x720x24 -nolisten tcp &
display_pid=$!
node_pid=''
cleanup() {
  kill -TERM "$display_pid" 2>/dev/null || true
  wait "$display_pid" 2>/dev/null || true
}
shutdown() {
  trap '' TERM INT
  if [ -n "$node_pid" ]; then
    kill -TERM "$node_pid" 2>/dev/null || true
    wait "$node_pid" 2>/dev/null || true
  fi
  exit 0
}
trap cleanup EXIT
trap shutdown TERM INT
for attempt in {1..50}; do
  [ -S /tmp/.X11-unix/X99 ] && break
  kill -0 "$display_pid" 2>/dev/null || exit 1
  sleep 0.1
done
[ -S /tmp/.X11-unix/X99 ] || exit 1
node --require ./dist/tracing.js dist/main.js &
node_pid=$!
set +e
wait "$node_pid"
exit $?
