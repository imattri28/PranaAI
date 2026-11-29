#!/bin/sh
# Start as root only long enough to make the data volume writable, then drop to the unprivileged user.
# Volumes created by older images (which ran as root) keep root-owned files; fix them on every start.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R prana:prana /data
  exec setpriv --reuid=prana --regid=prana --init-groups "$@"
fi
exec "$@"
