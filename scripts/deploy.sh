#!/bin/sh
# Deploy to the server. The server folder is a git clone of this repo: it pulls the pushed main branch;
# tiles are not in git and are copied from here. Then rebuild and restart.
# (.env is created from .env.example on the first deploy and never overwritten.)
# Target: HOST and DIR from scripts/deploy.local (not in git, see deploy.local.example).
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  ""|--tiles|--wait) ;;
  *) echo "Unknown option $1. Use: scripts/deploy.sh [--wait | --tiles]" >&2; exit 1 ;;
esac
[ -f scripts/deploy.local ] || { echo "Missing scripts/deploy.local: copy scripts/deploy.local.example and fill in." >&2; exit 1; }
. scripts/deploy.local
: "${HOST:?HOST not set in scripts/deploy.local}" "${DIR:?DIR not set in scripts/deploy.local}"

# The manifest carries the tile version and rsync would copy it before the tiles: a phone that loads in between would keep
# old tiles as new ones. So first all tiles, then the manifest, together with removing tiles that no longer exist.
copy_tiles() {
  rsync -a --exclude=/manifest.json tiles/ "$HOST:$DIR/tiles/"
  rsync -a --delete tiles/ "$HOST:$DIR/tiles/"
}

# --tiles: only copy tiles/ (manifest, peak list, terrain). The container mounts it, so no rebuild or restart;
# the app reads tiles/manifest.json on its next start.
if [ "${1:-}" = "--tiles" ]; then
  [ -f tiles/manifest.json ] || { echo "No tiles/manifest.json: build the tiles first." >&2; exit 1; }
  copy_tiles
  exit 0
fi

# the server gets what is pushed, so make sure that is what is here
if [ -n "$(git status --porcelain)" ]; then
  echo "Uncommitted changes: commit and push first." >&2; git status --short >&2; exit 1
fi
git fetch -q origin
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "HEAD is not origin/main: push (or pull) first." >&2; exit 1
fi

# no public page with an unfinished imprint
if grep -qs '\[\[' info.html; then
  echo "info.html still has [[placeholders]]: fill in name and address first." >&2; exit 1
fi

# only what passed the tests on GitHub (.github/workflows/tests.yml) goes live
sha=$(git rev-parse HEAD)

# --wait: wait for a run that is still going; the check below then decides. After a push GitHub needs a moment to list it.
if [ "${1:-}" = "--wait" ]; then
  id= tries=0
  while [ -z "$id" ] && [ $tries -lt 12 ]; do
    [ $tries -eq 0 ] || sleep 5
    id=$(gh run list --workflow tests.yml --branch main --commit "$sha" --limit 1 --json databaseId --jq '.[].databaseId') ||
      { echo "Cannot check the tests on GitHub (needs gh, logged in)." >&2; exit 1; }
    tries=$((tries + 1))
  done
  [ -z "$id" ] || gh run watch "$id" --interval 10
fi

run=$(gh run list --workflow tests.yml --branch main --commit "$sha" --limit 1 \
  --json status,conclusion --jq '.[] | "\(.status) \(.conclusion)"') ||
  { echo "Cannot check the tests on GitHub (needs gh, logged in)." >&2; exit 1; }
case "$run" in
  "completed success") ;;
  "") echo "No test run on GitHub for $sha yet: try again shortly." >&2; exit 1 ;;
  completed*) echo "Tests on GitHub did not pass ($run): fix them first, see 'gh run list'." >&2; exit 1 ;;
  *) echo "Tests on GitHub have not finished ($run): use 'scripts/deploy.sh --wait'." >&2; exit 1 ;;
esac

ssh "$HOST" "cd $DIR && git pull -q --ff-only && git log -1 --format='server at %h %s'"
copy_tiles
ssh "$HOST" "cd $DIR && { test -e .env || (umask 077 && cp .env.example .env); } && docker compose up -d --build && docker compose ps"
