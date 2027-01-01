#!/usr/bin/env bash
# Typecheck and build the client and the Multiplayer server.
set -euo pipefail
cd "$(dirname "$0")/.."
timeout 180 npx tsc -b
timeout 180 npx tsc -p tsconfig.server.json --noEmit
timeout 180 npx vite build
timeout 180 npm run build:server
