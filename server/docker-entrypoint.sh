#!/bin/sh
set -e

DATA_PATH="${DATA_DIR:-/app/data}"
mkdir -p "$DATA_PATH/users"
chown -R node:node "$DATA_PATH"

exec su-exec node "$@"
