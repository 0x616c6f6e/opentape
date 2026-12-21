#!/bin/sh
set -e

DATA_PATH="${DATA_DIR:-/app/data}"
mkdir -p "$DATA_PATH/users" 2>/dev/null || true
chown -R node:node "$DATA_PATH" 2>/dev/null || true

# Drop to non-root node user if writable; otherwise run directly so host bind mounts never fail EACCES
if su-exec node sh -c "touch '$DATA_PATH/users/.perm_check' && rm -f '$DATA_PATH/users/.perm_check'" 2>/dev/null; then
  exec su-exec node "$@"
else
  echo "[OpenTape] Notice: Running without uid drop because bind mount $DATA_PATH is not writable by uid 1000"
  exec "$@"
fi
