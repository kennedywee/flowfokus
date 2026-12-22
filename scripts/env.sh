#!/usr/bin/env bash
# Source from repository scripts. A local .env can override the defaults.
if [[ -f .env ]]; then
  set -a
  source .env
  set +a
fi
export API_BASE_URL="${API_BASE_URL:-http://127.0.0.1:4000}"
