#!/bin/sh
# Deploy to the server. The server folder is a git clone of this repo: it pulls the pushed main branch;
# tiles are not in git and are copied from here. Then rebuild and restart.
# (.env is created from .env.example on the first deploy and never overwritten.)
# Target: HOST and DIR from scripts/deploy.local (not in git, see deploy.local.example).
set -eu
cd "$(dirname "$0")/.."
[ -f scripts/deploy.local ] || { echo "Missing scripts/deploy.local: copy scripts/deploy.local.example and fill in." >&2; exit 1; }
. scripts/deploy.local
: "${HOST:?HOST not set in scripts/deploy.local}" "${DIR:?DIR not set in scripts/deploy.local}"

# --tiles: only copy tiles/ (manifest, peak list, terrain). The container mounts it, so no rebuild or restart;
# the app reads tiles/manifest.json on its next start.
if [ "${1:-}" = "--tiles" ]; then
  [ -f tiles/manifest.json ] || { echo "No tiles/manifest.json: build the tiles first." >&2; exit 1; }
  rsync -a --delete tiles/ "$HOST:$DIR/tiles/"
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

# only what passed the tests on GitHub (.github/workflows/tests.yml) goes live
sha=$(git rev-parse HEAD)
run=$(gh run list --workflow tests.yml --branch main --commit "$sha" --limit 1 \
  --json status,conclusion --jq '.[] | "\(.status) \(.conclusion)"') ||
  { echo "Cannot check the tests on GitHub (needs gh, logged in)." >&2; exit 1; }
case "$run" in
  "completed success") ;;
  "") echo "No test run on GitHub for $sha yet: try again shortly." >&2; exit 1 ;;
  completed*) echo "Tests on GitHub did not pass ($run): fix them first, see 'gh run list'." >&2; exit 1 ;;
  *) echo "Tests on GitHub have not finished ($run): wait, see 'gh run watch'." >&2; exit 1 ;;
esac

ssh "$HOST" "cd $DIR && git pull -q --ff-only && git log -1 --format='server at %h %s'"
rsync -a --delete tiles/ "$HOST:$DIR/tiles/"
ssh "$HOST" "cd $DIR && { test -e .env || (umask 077 && cp .env.example .env); } && docker compose up -d --build && docker compose ps"
