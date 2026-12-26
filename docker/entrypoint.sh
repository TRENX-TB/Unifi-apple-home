#!/bin/sh
# Starts the app as an ordinary user, whichever way the container was started.
set -eu
data=${DATA_DIR:-/config}

if [ "$(id -u)" = 0 ]; then
  uid=${PUID:-1000} gid=${PGID:-1000}
  case "$uid$gid" in *[!0-9]*) echo "PUID and PGID have to be numbers" >&2; exit 1 ;; esac
  [ "$uid" -ne 0 ] || { echo "PUID can't be 0: the app doesn't run as root" >&2; exit 1; }
  mkdir -p "$data"
  find "$data" \( ! -uid "$uid" -o ! -gid "$gid" \) -exec chown -h "$uid:$gid" {} +
  groups=$gid
  for dev in /dev/dri/renderD*; do [ -c "$dev" ] && groups="$groups,$(stat -c %g "$dev")"; done       # Quick Sync
  exec setpriv --reuid "$uid" --regid "$gid" --groups "$groups" --inh-caps=-all --bounding-set=-all --no-new-privs "$@"
fi

if [ ! -w "$data" ] || { [ -e "$data/config.json" ] && [ ! -r "$data/config.json" ]; }; then
  echo "The settings folder can't be used by user $(id -u):$(id -g). On the host, run: chown -R $(id -u):$(id -g) <the folder mounted at $data>" >&2
  exit 1
fi
exec "$@"
