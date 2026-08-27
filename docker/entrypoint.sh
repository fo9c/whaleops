#!/bin/sh
set -eu
YINGYAN_API_PORT=8235 YINGYAN_API_HOST=127.0.0.1 node /app/server/index.mjs &
nginx -g 'daemon off;'
