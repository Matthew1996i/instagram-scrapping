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
if [ -d "$profile_dir/accounts" ]; then
  for account_dir in "$profile_dir"/accounts/*; do
    [ -d "$account_dir" ] || continue
    rm -f -- "$account_dir/SingletonLock" "$account_dir/SingletonCookie" "$account_dir/SingletonSocket"
  done
fi

export DISPLAY=:99
Xvfb "$DISPLAY" -screen 0 1280x720x24 -nolisten tcp &
display_pid=$!
node_pid=''
vnc_pid=''
websockify_pid=''
cleanup() {
  [ -z "$websockify_pid" ] || kill -TERM "$websockify_pid" 2>/dev/null || true
  [ -z "$vnc_pid" ] || kill -TERM "$vnc_pid" 2>/dev/null || true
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
if [ "${AUTH_REMOTE_ENABLED:-false}" = true ]; then
  password_file=/app/data/remote-auth.password
  [ -r "$password_file" ] || { echo 'remote_auth_password_missing' >&2; exit 1; }
  IFS= read -r remote_password < "$password_file"
  [ "${#remote_password}" -eq 8 ] || { echo 'remote_auth_password_must_have_8_characters' >&2; exit 1; }
  umask 077
  x11vnc -storepasswd "$remote_password" /tmp/remote-auth.vnc >/dev/null 2>&1
  unset remote_password
  x11vnc -display "$DISPLAY" -localhost -rfbport 5900 -rfbauth /tmp/remote-auth.vnc -forever -shared -quiet &
  vnc_pid=$!
  websockify --web=/usr/share/novnc/ 6080 127.0.0.1:5900 &
  websockify_pid=$!
fi
entrypoint=dist/scraper.js
if [ -n "${SCRAPER_LOGIN_INDEX:-}" ]; then
  export LOGIN_INDEX="$SCRAPER_LOGIN_INDEX"
  entrypoint=dist/scraper-login.js
fi
node --require ./dist/tracing.js "$entrypoint" &
node_pid=$!
set +e
wait "$node_pid"
exit $?
