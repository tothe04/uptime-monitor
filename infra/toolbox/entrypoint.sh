#!/bin/sh
# Runs the given command and hands the files it created back to the host user (Linux and macOS).
"$@"
status=$?
if [ -n "${LOCAL_UID:-}" ]; then
  chown -R "$LOCAL_UID:${LOCAL_GID:-$LOCAL_UID}" /work/infra 2>/dev/null || true
fi
exit "$status"
