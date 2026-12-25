#!/usr/bin/env bash
# Makes the checkout on a boat sandbox match this working tree, uncommitted and new files included, without touching
# GitHub or your index. Runs on your own machine; changes made on the sandbox are overwritten.
# Usage: scripts/boat/sync.sh <sandbox-id>
set -euo pipefail

id=${1:?Usage: $0 <sandbox-id>}
cd "$(git rev-parse --show-toplevel)"

index=$(mktemp)
trap 'rm -f "$index"' EXIT
cp "$(git rev-parse --git-path index)" "$index"
GIT_INDEX_FILE=$index git -c core.autocrlf=input -c core.safecrlf=false add -A
tree=$(GIT_INDEX_FILE=$index git write-tree)
commit=$(git commit-tree "$tree" -p HEAD -m "boat sync")

GIT_SSH_COMMAND="boat ssh" GIT_SSH_VARIANT=simple git push --quiet --force "$id:OxideChat" "$commit:refs/boat/sync"
boat exec "$id" --cwd OxideChat --timeout 120 "git checkout --quiet --force --detach refs/boat/sync && git clean -fdq" >/dev/null
echo "Sandbox $id matches $(git rev-parse --abbrev-ref HEAD) at $(git rev-parse --short HEAD) plus local changes"
