#!/usr/bin/env bash
set -euo pipefail

[ "$#" -gt 0 ] || exit 0

SERVER="$(cd "$(dirname "$0")/../apps/server" && pwd)"

FILES=()
for file in "$@"; do
  FILES+=("${file#"$SERVER/"}")
done

cd "$SERVER"
if command -v mise >/dev/null 2>&1; then
  exec mise exec -- bundle exec rubocop --force-exclusion --format simple "${FILES[@]}"
elif command -v bundle >/dev/null 2>&1; then
  exec bundle exec rubocop --force-exclusion --format simple "${FILES[@]}"
fi
