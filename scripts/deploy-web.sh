#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Keep the deployed version untouched if the build fails.
exec 9>"${PUBLISH_ROOT:-/www/blog-data}/publish.lock"
flock -n 9 || { echo "Another web deployment is running." >&2; exit 1; }
pnpm build:web
RELEASES="${BLOG_RELEASES_DIR:-/www/blog-data/releases}"
RELEASE="$RELEASES/$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$RELEASE"
cp -a apps/web/dist/. "$RELEASE/"
test -s "$RELEASE/index.html"
chmod -R a+rX "$RELEASE"
ln -s "$RELEASE" "$RELEASES/.current-$$"
mv -Tf "$RELEASES/.current-$$" "$RELEASES/current"
KEEP="${PUBLISH_KEEP_RELEASES:-10}"
CURRENT_REAL="$(readlink -f "$RELEASES/current" || true)"
mapfile -t ALL_RELEASES < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' | sort -rn | awk '{print $2}')
if [ "${#ALL_RELEASES[@]}" -gt "$KEEP" ]; then
  for old in "${ALL_RELEASES[@]:$KEEP}"; do
    if [ "$old" != "$CURRENT_REAL" ]; then
      rm -rf "$old"
    fi
  done
fi
echo "Published web release: $RELEASE"
